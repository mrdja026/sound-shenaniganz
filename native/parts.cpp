// Finds the parts of a song (intro, verse, chorus, bridge, solo, break, instrumental, outro), its beats and its downbeats.
//   shenaniganz-parts <parts-model.bin> [number of models]
//   stdin: 32-bit float at 44.1 kHz, four channels in this order: bass, drums, everything else, vocals. stdout: JSON.
// The network is All-In-One by Taejun Kim and Juhan Nam (MIT), computed here directly, without Python.
#include <Accelerate/Accelerate.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

using Floats = std::vector<float>;
static constexpr int STEMS = 4, DIM = 24, HEADS = 2, HEAD = DIM / HEADS, KERNEL = 5, DEPTH = 11, FRAME = 2048, HOP = 441, FPS = 100, LABELS = 10, RATE = 44100;
static const char* NAMES[LABELS] = { "start", "end", "intro", "outro", "break", "bridge", "inst", "solo", "verse", "chorus" };

struct Dense { int in, out; const float *w, *b; };
struct Norm { const float *w, *b; };
struct Attention { const float* rpb; Dense q, k, v, out; };
struct Layer { Attention first, second; Norm before, after; Dense up, down; };
struct Model { const float *conv[3], *convBias[3]; Norm embed; Layer time[DEPTH], stems[DEPTH]; Norm last; Dense section, function, beat, downbeat; };

static float half (uint16_t h)
{
    const uint32_t sign = (uint32_t) (h & 0x8000) << 16; int exponent = (h >> 10) & 31; uint32_t m = h & 1023, bits;
    if (exponent == 0) return (sign ? -1.0f : 1.0f) * std::ldexp ((float) m, -24);
    bits = sign | (uint32_t) (exponent + 112) << 23 | m << 13;
    float f; std::memcpy (&f, &bits, 4); return f;
}

static void dense (const Dense& d, const float* x, float* y, long rows)
{
    for (long r = 0; r < rows; ++r) std::memcpy (y + r * d.out, d.b, sizeof (float) * (size_t) d.out);
    cblas_sgemm (CblasRowMajor, CblasNoTrans, CblasTrans, (int) rows, d.out, d.in, 1, x, d.in, d.w, d.in, 1, y, d.out);
}
static void norm (const Norm& n, const float* x, float* y, long rows, int width)
{
    for (long r = 0; r < rows; ++r, x += width, y += width)
    {
        float mean = 0, power = 0;
        for (int i = 0; i < width; ++i) mean += x[i];
        mean /= (float) width;
        for (int i = 0; i < width; ++i) power += (x[i] - mean) * (x[i] - mean);
        const float scale = 1.0f / std::sqrt (power / (float) width + 1e-5f);
        for (int i = 0; i < width; ++i) y[i] = (x[i] - mean) * scale * n.w[i] + n.b[i];
    }
}
// GELU with a close approximation of erf (error under 2e-7).
static void gelu (float* x, long n, Floats& work)
{
    work.resize ((size_t) n);
    float* e = work.data();
    for (long i = 0; i < n; ++i) e[i] = -0.5f * x[i] * x[i];
    const int count = (int) n;
    vvexpf (e, e, &count);
    for (long i = 0; i < n; ++i)
    {
        const float a = std::fabs (x[i]) * 0.70710678f, t = 1.0f / (1.0f + 0.3275911f * a);
        const float tail = e[i] * t * (0.254829592f + t * (-0.284496736f + t * (1.421413741f + t * (-1.453152027f + t * 1.061405429f))));
        x[i] *= x[i] >= 0 ? 1.0f - 0.5f * tail : 0.5f * tail;
    }
}

// Each moment looks at KERNEL moments around it, `step` frames apart. At the edges the window moves inside.
static long windowStart (long i, long length, long step)
{
    const long side = KERNEL / 2 * step, offset = i % step;
    if (i - side < 0) return offset;
    if (i + side < length) return i - side;
    const long last = offset + (length - 1 - offset) / step * step;
    return last - (KERNEL - 1) * step;
}
static void attend (const float* score, const float* const* values, int count, float* out)
{
    float p[KERNEL * KERNEL], top = score[0], sum = 0;
    for (int i = 1; i < count; ++i) top = std::max (top, score[i]);
    for (int i = 0; i < count; ++i) sum += p[i] = std::exp (score[i] - top);
    for (int d = 0; d < HEAD; ++d) out[d] = 0;
    for (int i = 0; i < count; ++i) { const float w = p[i] / sum; for (int d = 0; d < HEAD; ++d) out[d] += w * values[i][d]; }
}
static float dot (const float* a, const float* b) { float s = 0; for (int d = 0; d < HEAD; ++d) s += a[d] * b[d]; return s; }

struct Work { Floats q, k, v, mix, normed, sum, wide, middle, temp, both; };

// x: rows of DIM, already normalised and padded to `length`. Adds the result to `to` for the first `keep` rows.
static void timeAttention (const Attention& a, const float* x, long length, long keep, long step, float* to, Work& w)
{
    for (Floats* f : { &w.q, &w.k, &w.v }) f->resize ((size_t) (length * DIM));
    w.mix.resize ((size_t) (keep * DIM)); w.sum.resize ((size_t) (keep * DIM));
    dense (a.q, x, w.q.data(), length); dense (a.k, x, w.k.data(), length); dense (a.v, x, w.v.data(), length);
    const float scale = 1.0f / std::sqrt ((float) HEAD);
    for (long t = 0; t < keep; ++t)
    {
        const long start = windowStart (t, length, step), place = (t - start) / step;
        for (int h = 0; h < HEADS; ++h)
        {
            const float* q = &w.q[(size_t) (t * DIM + h * HEAD)]; float score[KERNEL]; const float* values[KERNEL];
            for (int i = 0; i < KERNEL; ++i)
            {
                const size_t at = (size_t) ((start + i * step) * DIM + h * HEAD);
                score[i] = dot (q, &w.k[at]) * scale + a.rpb[h * (2 * KERNEL - 1) + KERNEL - 1 - place + i]; values[i] = &w.v[at];
            }
            attend (score, values, KERNEL, &w.mix[(size_t) (t * DIM + h * HEAD)]);
        }
    }
    dense (a.out, w.mix.data(), w.sum.data(), keep);
    for (size_t i = 0; i < (size_t) (keep * DIM); ++i) to[i] += w.sum[i];
}
// The same across the stems: five rows (one of them empty) by five neighbouring frames.
static void stemAttention (const Attention& a, const Floats& x, long length, long keep, Floats& to, Work& w)
{
    const long all = KERNEL * length;
    for (Floats* f : { &w.q, &w.k, &w.v }) f->resize ((size_t) (all * DIM));
    dense (a.q, x.data(), w.q.data(), all); dense (a.k, x.data(), w.k.data(), all); dense (a.v, x.data(), w.v.data(), all);
    w.mix.resize ((size_t) (STEMS * keep * DIM)); w.sum.resize (w.mix.size());
    const float scale = 1.0f / std::sqrt ((float) HEAD);
    const int side = 2 * KERNEL - 1;
    for (int s = 0; s < STEMS; ++s) for (long t = 0; t < keep; ++t)
    {
        const long start = windowStart (t, length, 1), place = t - start;
        for (int h = 0; h < HEADS; ++h)
        {
            const float* q = &w.q[(size_t) ((s * length + t) * DIM + h * HEAD)]; float score[KERNEL * KERNEL]; const float* values[KERNEL * KERNEL];
            for (int r = 0; r < KERNEL; ++r) for (int i = 0; i < KERNEL; ++i)
            {
                const size_t at = (size_t) ((r * length + start + i) * DIM + h * HEAD);
                score[r * KERNEL + i] = dot (q, &w.k[at]) * scale + a.rpb[(h * side + KERNEL - 1 - s + r) * side + KERNEL - 1 - place + i]; values[r * KERNEL + i] = &w.v[at];
            }
            attend (score, values, KERNEL * KERNEL, &w.mix[(size_t) ((s * keep + t) * DIM + h * HEAD)]);
        }
    }
    dense (a.out, w.mix.data(), w.sum.data(), STEMS * keep);
    for (size_t i = 0; i < to.size(); ++i) to[i] += w.sum[i];
}
static void feedForward (const Layer& l, const float* x, const float* base, float* to, long rows, int width, Work& w)
{
    static constexpr long BLOCK = 1024;
    for (long r = 0; r < rows; r += BLOCK)
    {
        const long n = std::min (BLOCK, rows - r);
        w.wide.resize ((size_t) (n * l.up.in)); w.middle.resize ((size_t) (n * l.up.out)); w.sum.resize ((size_t) (n * DIM));
        norm (l.after, x + r * width, w.wide.data(), n, width);
        dense (l.up, w.wide.data(), w.middle.data(), n);
        gelu (w.middle.data(), n * l.up.out, w.temp);
        dense (l.down, w.middle.data(), w.sum.data(), n);
        for (long i = 0; i < n * DIM; ++i) to[r * DIM + i] = base[r * DIM + i] + w.sum[(size_t) i];
    }
}

// Convolution over frames and bands, then the loudest of every three bands.
static Floats convolve (const Floats& x, int channels, long frames, int bands, const float* w, const float* b, int out, int high, int wide, int& left)
{
    const int width = bands - wide + 1; left = width / 3;
    Floats y ((size_t) (out * frames * left)), row ((size_t) width);
    for (int o = 0; o < out; ++o) for (long t = 0; t < frames; ++t)
    {
        std::fill (row.begin(), row.end(), b[o]);
        for (int c = 0; c < channels; ++c) for (int k = 0; k < high; ++k)
        {
            const long from = t + k - high / 2;
            if (from < 0 || from >= frames) continue;
            const float* in = &x[(size_t) ((c * frames + from) * bands)];
            for (int j = 0; j < wide; ++j) { const float g = w[((o * channels + c) * high + k) * wide + j]; for (int f = 0; f < width; ++f) row[(size_t) f] += g * in[f + j]; }
        }
        for (int f = 0; f < left; ++f)
        {
            const float v = std::max ({ row[(size_t) (3 * f)], row[(size_t) (3 * f + 1)], row[(size_t) (3 * f + 2)] });
            y[(size_t) ((o * frames + t) * left + f)] = v > 0 ? v : std::expm1 (v);
        }
    }
    return y;
}

struct Heard { Floats section, function, beat, downbeat; };
static void run (const Model& m, const std::vector<Floats>& spectra, long frames, int bands, Heard& heard)
{
    Work w;
    Floats x ((size_t) (STEMS * frames * DIM));
    for (int s = 0; s < STEMS; ++s)
    {
        int b = bands;
        Floats y = convolve (spectra[(size_t) s], 1, frames, b, m.conv[0], m.convBias[0], DIM / 2, 3, 3, b);
        y = convolve (y, DIM / 2, frames, b, m.conv[1], m.convBias[1], DIM, 1, 12, b);
        y = convolve (y, DIM, frames, b, m.conv[2], m.convBias[2], DIM, 3, 3, b);
        Floats turned ((size_t) (frames * DIM));
        for (long t = 0; t < frames; ++t) for (int c = 0; c < DIM; ++c) turned[(size_t) (t * DIM + c)] = y[(size_t) (c * frames + t)];
        norm (m.embed, turned.data(), &x[(size_t) (s * frames * DIM)], frames, DIM);
    }
    const size_t size = (size_t) (frames * DIM);
    for (int i = 0; i < DEPTH; ++i)
    {
        const long step = std::min (1L << i, 3200L);
        {
            const Layer& l = m.time[i];
            const long length = std::max (frames, 2 * KERNEL * step);
            for (int s = 0; s < STEMS; ++s)
            {
                float* at = &x[(size_t) s * size];
                w.normed.assign ((size_t) (length * DIM), 0.0f);
                norm (l.before, at, w.normed.data(), frames, DIM);
                Floats one (at, at + size), two = one, both (2 * size);
                timeAttention (l.first, w.normed.data(), length, frames, step, one.data(), w);
                timeAttention (l.second, w.normed.data(), length, frames, 2 * step, two.data(), w);
                for (long t = 0; t < frames; ++t)
                {
                    std::memcpy (&both[(size_t) (2 * t * DIM)], &one[(size_t) (t * DIM)], sizeof (float) * DIM);
                    std::memcpy (&both[(size_t) ((2 * t + 1) * DIM)], &two[(size_t) (t * DIM)], sizeof (float) * DIM);
                }
                for (size_t j = 0; j < size; ++j) one[j] = 0.5f * (one[j] + two[j]);
                feedForward (l, both.data(), one.data(), at, frames, 2 * DIM, w);
            }
        }
        const Layer& l = m.stems[i];
        const long length = std::max (frames, (long) KERNEL);
        Floats padded ((size_t) (KERNEL * length * DIM), 0.0f), mixed = x;
        for (int s = 0; s < STEMS; ++s) norm (l.before, &x[(size_t) s * size], &padded[(size_t) (s * length * DIM)], frames, DIM);
        stemAttention (l.first, padded, length, frames, mixed, w);
        feedForward (l, mixed.data(), mixed.data(), x.data(), STEMS * frames, DIM, w);
    }
    Floats last (x.size()), joined ((size_t) (frames * STEMS * DIM));
    norm (m.last, x.data(), last.data(), STEMS * frames, DIM);
    for (int s = 0; s < STEMS; ++s) for (long t = 0; t < frames; ++t)
        std::memcpy (&joined[(size_t) ((t * STEMS + s) * DIM)], &last[(size_t) ((s * frames + t) * DIM)], sizeof (float) * DIM);
    for (Floats* f : { &heard.section, &heard.beat, &heard.downbeat }) f->resize ((size_t) frames);
    heard.function.resize ((size_t) (frames * LABELS));
    dense (m.section, joined.data(), heard.section.data(), frames);
    dense (m.function, joined.data(), heard.function.data(), frames);
    dense (m.beat, joined.data(), heard.beat.data(), frames);
    dense (m.downbeat, joined.data(), heard.downbeat.data(), frames);
}

// Finds the most likely row of beats in 4/4, where the tempo can change only a little from one beat to the next.
// The way of counting is the bar pointer model from madmom. The first downbeat is beats[first], and then every fourth beat.
static std::vector<double> countBeats (const Floats& beat, const Floats& downbeat, int& first)
{
    static constexpr int SHORT = FPS * 60 / 215 + 1, LONG = FPS * 60 / 55, TEMPOS = LONG - SHORT + 1;
    static constexpr float LOW = 0.05f, NEVER = -1e30f;
    long from = 0, to = (long) beat.size();
    while (from < to && std::max (beat[(size_t) from], downbeat[(size_t) from]) < LOW) ++from;
    while (to > from && std::max (beat[(size_t) to - 1], downbeat[(size_t) to - 1]) < LOW) --to;
    const long length = to - from;
    first = 0;
    if (length < 4 * LONG) return {};
    int place[TEMPOS], size = 0;
    for (int k = 0; k < TEMPOS; ++k) { place[k] = size; size += SHORT + k; }
    Floats change (TEMPOS * TEMPOS);
    for (int a = 0; a < TEMPOS; ++a)
    {
        double sum = 0, value[TEMPOS];
        for (int b = 0; b < TEMPOS; ++b) sum += value[b] = std::exp (-100.0 * std::fabs ((double) (SHORT + b) / (SHORT + a) - 1));
        for (int b = 0; b < TEMPOS; ++b) change[(size_t) (a * TEMPOS + b)] = value[b] / sum > 1e-12 ? (float) std::log (value[b] / sum) : NEVER;
    }
    Floats now ((size_t) (4 * size), 0.0f), ends (4 * TEMPOS);
    std::vector<uint8_t> back ((size_t) (length * 4 * TEMPOS));
    for (long t = 0; t < length; ++t)
    {
        const float down = downbeat[(size_t) (from + t)], other = std::max (1e-8f, beat[(size_t) (from + t)] - down), none = std::log (std::max (1e-8f, 1 - other - down) / 15), hit[2] = { std::log (std::max (1e-8f, other)), std::log (std::max (1e-8f, down)) };
        for (int b = 0; b < 4; ++b) for (int k = 0; k < TEMPOS; ++k) ends[(size_t) (b * TEMPOS + k)] = now[(size_t) (b * size + place[k] + SHORT + k - 1)];
        for (int b = 0; b < 4; ++b) for (int k = 0; k < TEMPOS; ++k)
        {
            float* at = &now[(size_t) (b * size + place[k])]; const int long_ = SHORT + k, near = (long_ - 1) / 16 + 1;
            if (t)
            {
                std::memmove (at + 1, at, sizeof (float) * (size_t) (long_ - 1));
                const float* old = &ends[(size_t) ((b + 3) % 4 * TEMPOS)]; float best = -2e30f; int which = k;
                for (int a = 0; a < TEMPOS; ++a) { const float v = old[a] + change[(size_t) (a * TEMPOS + k)]; if (v > best) { best = v; which = a; } }
                at[0] = best; back[(size_t) ((t * 4 + b) * TEMPOS + k)] = (uint8_t) which;
            }
            for (int i = 0; i < near; ++i) at[i] += hit[b == 0];
            for (int i = near; i < long_; ++i) at[i] += none;
        }
    }
    long best = std::max_element (now.begin(), now.end()) - now.begin();
    int b = (int) (best / size), k = TEMPOS - 1, inside = (int) (best % size);
    while (place[k] > inside) --k;
    long t = length - 1 - (inside - place[k]);
    std::vector<double> beats; std::vector<int> count;
    while (t >= 0)
    {
        // The loudest moment in the first sixteenth of the beat is the hit itself.
        long top = t;
        for (long i = t; i < std::min (length, t + (SHORT + k - 1) / 16 + 1); ++i) if (std::max (beat[(size_t) (from + i)], downbeat[(size_t) (from + i)]) > std::max (beat[(size_t) (from + top)], downbeat[(size_t) (from + top)])) top = i;
        beats.push_back ((double) (from + top) / FPS); count.push_back (b);
        if (! t) break;
        const int before = back[(size_t) ((t * 4 + b) * TEMPOS + k)];
        b = (b + 3) % 4; k = before; t -= SHORT + k;
    }
    std::reverse (beats.begin(), beats.end());
    if (! count.empty()) first = (4 - count.back()) % 4;
    return beats;
}

static Floats spectrum (const Floats& audio, int channel, long frames, const float* filters, int bands)
{
    const long n = (long) audio.size() / STEMS;
    Floats out ((size_t) (frames * bands)), window (FRAME), in (FRAME), re (FRAME / 2), im (FRAME / 2), size (FRAME / 2);
    for (int i = 0; i < FRAME; ++i) window[(size_t) i] = (float) (0.5 - 0.5 * std::cos (2 * M_PI * i / (FRAME - 1)));
    FFTSetup fft = vDSP_create_fftsetup (11, kFFTRadix2);
    for (long t = 0; t < frames; ++t)
    {
        for (int i = 0; i < FRAME; ++i) { const long p = t * HOP - FRAME / 2 + i; in[(size_t) i] = p >= 0 && p < n ? audio[(size_t) (p * STEMS + channel)] * window[(size_t) i] : 0.0f; }
        DSPSplitComplex z { re.data(), im.data() };
        vDSP_ctoz ((const DSPComplex*) in.data(), 2, &z, 1, FRAME / 2);
        vDSP_fft_zrip (fft, &z, 1, 11, kFFTDirection_Forward);
        im[0] = 0;
        for (int i = 0; i < FRAME / 2; ++i) size[(size_t) i] = 0.5f * std::sqrt (re[(size_t) i] * re[(size_t) i] + im[(size_t) i] * im[(size_t) i]);
        float* y = &out[(size_t) (t * bands)];
        vDSP_mmul (size.data(), 1, filters, 1, y, 1, 1, (vDSP_Length) bands, FRAME / 2);
        for (int b = 0; b < bands; ++b) y[b] = std::log10 (y[b] + 1.0f);
    }
    vDSP_destroy_fftsetup (fft);
    return out;
}

int main (int count, char** args)
{
    if (count < 2) { std::fprintf (stderr, "usage: shenaniganz-parts <model> [number of models]\n"); return 2; }
    FILE* file = std::fopen (args[1], "rb");
    if (!file) { std::fprintf (stderr, "The model file is missing.\n"); return 1; }
    char mark[8]; int32_t head[3];
    if (std::fread (mark, 1, 8, file) != 8 || std::memcmp (mark, "SHPARTS1", 8) || std::fread (head, 4, 3, file) != 3 || head[0] < 1 || head[0] > 16 || head[1] != 81 || head[2] != FRAME / 2)
    { std::fprintf (stderr, "The model file is damaged.\n"); return 1; }
    const int bands = head[1], models = std::min (head[0], count > 2 ? std::max (1, std::atoi (args[2])) : head[0]);
    Floats filters ((size_t) (bands * head[2]));
    if (std::fread (filters.data(), 4, filters.size(), file) != filters.size()) { std::fprintf (stderr, "The model file is damaged.\n"); return 1; }
    static constexpr long WEIGHTS = 300631;
    std::vector<uint16_t> raw ((size_t) (WEIGHTS * models));
    if (std::fread (raw.data(), 2, raw.size(), file) != raw.size()) { std::fprintf (stderr, "The model file is damaged.\n"); return 1; }
    std::fclose (file);
    Floats weights (raw.size());
    for (size_t i = 0; i < raw.size(); ++i) weights[i] = half (raw[i]);

    Floats audio;
    { std::vector<float> part (1 << 18); size_t got; while ((got = std::fread (part.data(), 4, part.size(), stdin)) > 0) audio.insert (audio.end(), part.begin(), part.begin() + (long) got); }
    const long samples = (long) audio.size() / STEMS, frames = (samples + HOP - 1) / HOP;
    if (frames < FPS) { std::fprintf (stderr, "The song is too short.\n"); return 1; }

    std::vector<Floats> spectra (STEMS);
    { std::vector<std::thread> pool; for (int s = 0; s < STEMS; ++s) pool.emplace_back ([&, s] { spectra[(size_t) s] = spectrum (audio, s, frames, filters.data(), bands); }); for (auto& t : pool) t.join(); }
    // Level of every stem ten times per second.
    const long steps = samples / (RATE / 10);
    std::vector<Floats> level (STEMS, Floats ((size_t) steps));
    for (int c = 0; c < STEMS; ++c) for (long t = 0; t < steps; ++t)
    {
        double power = 0;
        for (long i = t * (RATE / 10); i < (t + 1) * (RATE / 10); ++i) power += (double) audio[(size_t) (i * STEMS + c)] * audio[(size_t) (i * STEMS + c)];
        level[(size_t) c][(size_t) t] = (float) (power / (RATE / 10));
    }
    Floats().swap (audio);

    std::vector<Model> nets ((size_t) models);
    for (int n = 0; n < models; ++n)
    {
        const float* p = &weights[(size_t) (n * WEIGHTS)];
        const auto take = [&] (long size) { const float* at = p; p += size; return at; };
        const auto linear = [&] (int in, int out) { Dense d { in, out, nullptr, nullptr }; d.w = take ((long) in * out); d.b = take (out); return d; };
        const auto layerNorm = [&] (int width) { Norm v; v.w = take (width); v.b = take (width); return v; };
        const auto attention = [&] (int table) { Attention a; a.rpb = take (table); a.q = linear (DIM, DIM); a.k = linear (DIM, DIM); a.v = linear (DIM, DIM); a.out = linear (DIM, DIM); return a; };
        Model& m = nets[(size_t) n];
        m.conv[0] = take (DIM / 2 * 9); m.convBias[0] = take (DIM / 2);
        m.conv[1] = take (DIM * DIM / 2 * 12); m.convBias[1] = take (DIM);
        m.conv[2] = take (DIM * DIM * 9); m.convBias[2] = take (DIM);
        m.embed = layerNorm (DIM);
        for (int i = 0; i < DEPTH; ++i)
        {
            Layer& t = m.time[i];
            t.first = attention (HEADS * 9); t.second = attention (HEADS * 9);
            t.before = layerNorm (DIM); t.after = layerNorm (2 * DIM); t.up = linear (2 * DIM, 8 * DIM); t.down = linear (8 * DIM, DIM);
            Layer& s = m.stems[i];
            s.first = attention (HEADS * 81); s.before = layerNorm (DIM); s.after = layerNorm (DIM); s.up = linear (DIM, 4 * DIM); s.down = linear (4 * DIM, DIM);
        }
        m.last = layerNorm (DIM); m.section = linear (STEMS * DIM, 1); m.function = linear (STEMS * DIM, LABELS); m.beat = linear (STEMS * DIM, 1); m.downbeat = linear (STEMS * DIM, 1);
    }
    std::vector<Heard> results ((size_t) models);
    {
        // A few at a time, so the computer stays usable.
        const int lanes = std::max (1, std::min (models, (int) std::thread::hardware_concurrency() / 2));
        std::vector<std::thread> pool;
        for (int l = 0; l < lanes; ++l) pool.emplace_back ([&, l] { for (int n = l; n < models; n += lanes) run (nets[(size_t) n], spectra, frames, bands, results[(size_t) n]); });
        for (auto& t : pool) t.join();
    }
    Floats section ((size_t) frames), beat ((size_t) frames), downbeat ((size_t) frames), chance ((size_t) (frames * LABELS));
    for (int n = 0; n < models; ++n)
    {
        const Heard& h = results[(size_t) n];
        for (size_t i = 0; i < section.size(); ++i) { section[i] += h.section[i] / (float) models; beat[i] += h.beat[i] / (float) models; downbeat[i] += h.downbeat[i] / (float) models; }
        for (size_t i = 0; i < chance.size(); ++i) chance[i] += h.function[i] / (float) models;
    }
    if (const char* debug = std::getenv ("SHENANIGANZ_PARTS_DEBUG"))
        if (FILE* out = std::fopen (debug, "wb")) { std::fwrite (spectra[0].data(), 4, spectra[0].size(), out); std::fwrite (section.data(), 4, section.size(), out); std::fwrite (chance.data(), 4, chance.size(), out); std::fclose (out); }
    for (Floats* f : { &section, &beat, &downbeat }) for (auto& v : *f) v = 1.0f / (1.0f + std::exp (-v));
    int first = 0; const std::vector<double> beats = countBeats (beat, downbeat, first);
    for (long t = 0; t < frames; ++t)
    {
        float* p = &chance[(size_t) (t * LABELS)]; float top = *std::max_element (p, p + LABELS), sum = 0;
        for (int i = 0; i < LABELS; ++i) sum += p[i] = std::exp (p[i] - top);
        for (int i = 0; i < LABELS; ++i) p[i] /= sum;
    }
    // A border is the highest point within 12 seconds on both sides.
    std::vector<long> borders { 0 };
    for (long t = 1; t < frames; ++t)
    {
        bool best = section[(size_t) t] > 0;
        for (long o = std::max (0L, t - 12 * FPS); best && o <= std::min (frames - 1, t + 12 * FPS); ++o) if (section[(size_t) o] > section[(size_t) t]) best = false;
        if (best) borders.push_back (t);
    }
    borders.push_back (frames);
    // Where somebody sings, and what the singing is like at that moment, to find parts that come back.
    const auto middle = [] (Floats v, double at) { if (v.empty()) return 0.0f; const auto n = (long) (at * (double) (v.size() - 1)); std::nth_element (v.begin(), v.begin() + n, v.end()); return v[(size_t) n]; };
    const float loud = std::max (middle (level[3], 0.95) * 0.0158f, 3e-6f);
    std::vector<char> sung ((size_t) steps);
    Floats voice ((size_t) (steps * bands)), usual ((size_t) bands); long heard = 0;
    for (long t = 0; t < steps; ++t)
    {
        sung[(size_t) t] = level[3][(size_t) t] > loud;
        if (!sung[(size_t) t]) continue;
        ++heard;
        for (long f = t * 10; f < std::min (frames, (t + 1) * 10); ++f) for (int b = 0; b < bands; ++b) voice[(size_t) (t * bands + b)] += 0.1f * spectra[3][(size_t) (f * bands + b)];
        for (int b = 0; b < bands; ++b) usual[(size_t) b] += voice[(size_t) (t * bands + b)];
    }
    for (long t = 0; t < steps; ++t) if (sung[(size_t) t]) for (int b = 0; b < bands; ++b) voice[(size_t) (t * bands + b)] -= usual[(size_t) b] / (float) heard;
    Floats size ((size_t) steps);
    for (long t = 0; t < steps; ++t) for (int b = 0; b < bands; ++b) size[(size_t) t] += voice[(size_t) (t * bands + b)] * voice[(size_t) (t * bands + b)];
    const auto tenth = [&] (size_t i) { return std::min (steps, (borders[i] + 5) / 10); };
    const auto alike = [&] (size_t j, size_t i)
    {
        const long a = tenth (j), b = tenth (j + 1), c = tenth (i), d = tenth (i + 1), shortest = std::min (b - a, d - c), need = shortest * 3 / 5;
        float best = 0;
        if (shortest < 40) return best;
        for (long lag = a - d + need; lag < b - c - need; ++lag)
        {
            double both = 0, one = 0, two = 0;
            for (long t = std::max (a, c + lag); t < std::min (b, d + lag); ++t)
            {
                if (t - lag < 0) continue;
                one += size[(size_t) t]; two += size[(size_t) (t - lag)];
                if (!sung[(size_t) t] || !sung[(size_t) (t - lag)]) continue;
                const float *x = &voice[(size_t) (t * bands)], *y = &voice[(size_t) ((t - lag) * bands)];
                float sum = 0; for (int k = 0; k < bands; ++k) sum += x[k] * y[k];
                both += sum;
            }
            if (one > 0 && two > 0) best = std::max (best, (float) (both / std::sqrt (one * two)));
        }
        return best;
    };
    // How much the drums and bass jump at the start of a part, in dB: middle of the 8 seconds before and after.
    const auto lift = [&] (size_t i)
    {
        const long at = tenth (i); if (at < 20) return 0.0;
        const auto part = [&] (long from, long to) { Floats v; for (long t = std::max (0L, from); t < std::min (steps, to); ++t) v.push_back (level[0][(size_t) t] + level[1][(size_t) t]); return 10 * std::log10 ((double) middle (v, 0.5) + 1e-9); };
        return part (at, at + 80) - part (at - 80, at);
    };
    std::printf ("{\"parts\":[");
    for (size_t i = 0; i + 1 < borders.size(); ++i)
    {
        double mean[LABELS] = {}, singing = 0;
        for (long t = borders[i]; t < borders[i + 1]; ++t) for (int l = 0; l < LABELS; ++l) mean[l] += chance[(size_t) (t * LABELS + l)] / (double) (borders[i + 1] - borders[i]);
        for (long t = tenth (i); t < tenth (i + 1); ++t) singing += sung[(size_t) t] / (double) (tenth (i + 1) - tenth (i));
        std::printf ("%s{\"start\":%.2f,\"end\":%.2f,\"sung\":%.2f,\"lift\":%.1f,\"chance\":{", i ? "," : "", borders[i] / (double) FPS, std::min ((double) borders[i + 1] / FPS, samples / (double) RATE), singing, lift (i));
        for (int l = 0; l < LABELS; ++l) std::printf ("%s\"%s\":%.3f", l ? "," : "", NAMES[l], mean[l]);
        std::printf ("},\"like\":[");
        for (size_t k = 0; k < i; ++k) std::printf ("%s%.2f", k ? "," : "", alike (i, k));
        std::printf ("]}");
    }
    std::printf ("],\"first\":%d,\"beats\":[", first);
    for (size_t i = 0; i < beats.size(); ++i) std::printf ("%s%.2f", i ? "," : "", beats[i]);
    std::printf ("]}\n");
    return 0;
}
