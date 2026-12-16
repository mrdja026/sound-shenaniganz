// Finds the key of a song.
//   shenaniganz-key <key-model.bin>
//   stdin: 32-bit float at 44.1 kHz, mono, the whole song. stdout: {"key":[24 chances]}, from A major to G# major, then from A minor to G# minor, or null for silence.
// The network is by Filip Korzeniowski and Gerhard Widmer (madmom, CC BY-NC-SA 4.0: not for commercial use), computed here directly, without Python.
#include <Accelerate/Accelerate.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <vector>

using Floats = std::vector<float>;
static constexpr int FRAME = 8192, LOG2 = 13, HOP = 8820, RATE = 44100, KEYS = 24;

static float half (uint16_t h)
{
    const uint32_t sign = (uint32_t) (h & 0x8000) << 16; const int exponent = (h >> 10) & 31; const uint32_t m = h & 1023;
    if (exponent == 0) return (sign ? -1.0f : 1.0f) * std::ldexp ((float) m, -24);
    const uint32_t bits = sign | (uint32_t) (exponent + 112) << 23 | m << 13;
    float f; std::memcpy (&f, &bits, 4); return f;
}

static Floats spectrum (const Floats& audio, long frames, const Floats& filters, int bands)
{
    const long n = (long) audio.size();
    Floats out ((size_t) (frames * bands)), window (FRAME), in (FRAME), re (FRAME / 2), im (FRAME / 2), size (FRAME / 2);
    for (int i = 0; i < FRAME; ++i) window[(size_t) i] = (float) (0.5 - 0.5 * std::cos (2 * M_PI * i / (FRAME - 1)));
    FFTSetup fft = vDSP_create_fftsetup (LOG2, kFFTRadix2);
    for (long t = 0; t < frames; ++t)
    {
        for (int i = 0; i < FRAME; ++i) { const long p = t * HOP - FRAME / 2 + i; in[(size_t) i] = p >= 0 && p < n ? audio[(size_t) p] * window[(size_t) i] : 0.0f; }
        DSPSplitComplex z { re.data(), im.data() };
        vDSP_ctoz ((const DSPComplex*) in.data(), 2, &z, 1, FRAME / 2);
        vDSP_fft_zrip (fft, &z, 1, LOG2, kFFTDirection_Forward);
        im[0] = 0;
        for (int i = 0; i < FRAME / 2; ++i) size[(size_t) i] = 0.5f * std::sqrt (re[(size_t) i] * re[(size_t) i] + im[(size_t) i] * im[(size_t) i]);
        float* y = &out[(size_t) (t * bands)];
        vDSP_mmul (size.data(), 1, filters.data(), 1, y, 1, 1, (vDSP_Length) bands, FRAME / 2);
        for (int b = 0; b < bands; ++b) y[b] = std::log10 (y[b] + 1.0f);
    }
    vDSP_destroy_fftsetup (fft);
    return out;
}

struct Image { int channels; long rows; int width; Floats x; };   // x[channel][row][column]
struct Step { int in, out, kernel, pool; Floats bias, weights; };

// Convolution that keeps the size, ELU, and for some steps the loudest of every 2 x 2.
static Image apply (const Step& s, const Image& a)
{
    const int k = s.kernel, side = k / 2, w = a.width; const long rows = a.rows;
    Image y { s.out, rows, w, Floats ((size_t) (s.out * rows * w)) };
    static constexpr long BLOCK = 32;
    Floats tiles ((size_t) (s.in * k * k * BLOCK * w)), result ((size_t) (s.out * BLOCK * w));
    for (long r = 0; r < rows; r += BLOCK)
    {
        const long n = std::min (BLOCK, rows - r), spots = n * w;
        std::fill (tiles.begin(), tiles.end(), 0.0f);
        for (int c = 0; c < s.in; ++c) for (int i = 0; i < k; ++i) for (int j = 0; j < k; ++j)
        {
            float* line = &tiles[(size_t) (((c * k + i) * k + j) * spots)];
            const int shift = j - side, from = std::max (0, -shift), to = std::min (w, w - shift);
            for (long t = 0; t < n; ++t)
            {
                const long row = r + t + i - side;
                if (row >= 0 && row < rows && to > from) std::memcpy (line + t * w + from, &a.x[(size_t) ((c * rows + row) * w + from + shift)], sizeof (float) * (size_t) (to - from));
            }
        }
        cblas_sgemm (CblasRowMajor, CblasNoTrans, CblasNoTrans, s.out, (int) spots, s.in * k * k, 1, s.weights.data(), s.in * k * k, tiles.data(), (int) spots, 0, result.data(), (int) spots);
        for (int o = 0; o < s.out; ++o) for (long i = 0; i < spots; ++i)
        {
            const float v = result[(size_t) (o * spots + i)] + s.bias[(size_t) o];
            y.x[(size_t) ((o * rows + r) * w + i)] = v > 0 ? v : std::expm1 (v);
        }
    }
    if (! s.pool) return y;
    Image p { s.out, rows / 2, w / 2, Floats ((size_t) (s.out * (rows / 2) * (w / 2))) };
    for (int o = 0; o < s.out; ++o) for (long t = 0; t < p.rows; ++t) for (int f = 0; f < p.width; ++f)
    {
        const float* at = &y.x[(size_t) ((o * rows + 2 * t) * w + 2 * f)];
        p.x[(size_t) ((o * p.rows + t) * p.width + f)] = std::max ({ at[0], at[1], at[w], at[w + 1] });
    }
    return p;
}

int main (int count, char** args)
{
    const auto fail = [] (const char* text) { std::fprintf (stderr, "%s\n", text); return 1; };
    if (count < 2) { std::fprintf (stderr, "usage: shenaniganz-key <model>\n"); return 2; }
    FILE* file = std::fopen (args[1], "rb");
    if (! file) return fail ("The model file is missing.");
    const auto read = [&] (void* to, size_t size, size_t n) { return std::fread (to, size, n, file) == n; };
    char mark[8]; int32_t head[3];
    if (! read (mark, 1, 8) || std::memcmp (mark, "SHKEYS01", 8) || ! read (head, 4, 3) || head[0] < 8 || head[0] > 1000 || head[1] != FRAME / 2 || head[2] < 1 || head[2] > 50) return fail ("The model file is damaged.");
    const int bands = head[0];
    Floats filters ((size_t) bands * FRAME / 2);
    if (! read (filters.data(), 4, filters.size())) return fail ("The model file is damaged.");
    std::vector<Step> steps;
    for (int i = 0; i < head[2]; ++i)
    {
        int32_t d[4];
        if (! read (d, 4, 4) || d[0] != (i ? steps.back().out : 1) || d[1] < 1 || d[1] > 1000 || d[2] < 1 || d[2] > 9) return fail ("The model file is damaged.");
        Step s { d[0], d[1], d[2], d[3], Floats ((size_t) d[1]), Floats ((size_t) (d[0] * d[1] * d[2] * d[2])) };
        std::vector<uint16_t> raw (s.weights.size());
        if (! read (s.bias.data(), 4, s.bias.size()) || ! read (raw.data(), 2, raw.size())) return fail ("The model file is damaged.");
        std::transform (raw.begin(), raw.end(), s.weights.begin(), half);
        steps.push_back (std::move (s));
    }
    std::fclose (file);
    if (steps.back().out != KEYS) return fail ("The model file is damaged.");

    Floats audio;
    { Floats part (1 << 18); size_t got; while ((got = std::fread (part.data(), 4, part.size(), stdin)) > 0) audio.insert (audio.end(), part.begin(), part.begin() + (long) got); }
    const auto unknown = [] { std::printf ("{\"key\":null}\n"); return 0; };
    if ((long) audio.size() < 4L * RATE) return unknown();
    float top = 0;
    for (const float v : audio) top = std::max (top, std::fabs (v));
    if (top < 1e-4f) return unknown();

    const long frames = ((long) audio.size() + HOP - 1) / HOP;
    Image image { 1, frames, bands, spectrum (audio, frames, filters, bands) };
    for (const Step& s : steps) image = apply (s, image);
    double score[KEYS], best = -1e9, sum = 0;
    const size_t area = (size_t) (image.rows * image.width);
    for (int k = 0; k < KEYS; ++k) { score[k] = 0; for (size_t i = 0; i < area; ++i) score[k] += image.x[(size_t) k * area + i]; best = std::max (best, score[k] /= (double) area); }
    for (double& s : score) sum += s = std::exp (s - best);
    std::printf ("{\"key\":[");
    for (int k = 0; k < KEYS; ++k) std::printf ("%s%.4f", k ? "," : "", score[k] / sum);
    std::printf ("]}\n");
    return 0;
}
