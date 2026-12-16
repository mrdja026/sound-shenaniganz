// Listens to the notes of a song, so that the app can tell which singing fits which music.
//   shenaniganz-notes
//   stdin: 32-bit float at 44.1 kHz, four channels in this order: bass, drums, everything else, vocals.
//   stdout: 32-bit floats. First 1 (version), 20 (rows per second), tuning of the music and of the voice in cents.
//   Then one row per 50 ms: loudness of the four channels in dB (K-weighted), then 12 notes from C to B for the voice, the bass and the chords.
#include <Accelerate/Accelerate.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <thread>
#include <vector>

using Floats = std::vector<float>;
static constexpr int CHANNELS = 4, RATE = 44100, STEP = RATE / 20, FRAME = 16384, LOG2 = 14;
enum { BASS, DRUMS, OTHER, VOCALS };

// Loudness the way broadcast meters measure it.
static Floats loudness (const Floats& x, long rows)
{
    Floats out ((size_t) rows);
    double a1 = 0, a2 = 0, b1 = 0, b2 = 0;
    for (long r = 0; r < rows; ++r)
    {
        double power = 0;
        for (long i = r * STEP; i < (r + 1) * STEP; ++i)
        {
            const double in = x[(size_t) i], v = in + 1.6636551132560204 * a1 - 0.7125954280732254 * a2, y = 1.5308412300503478 * v - 2.6509799951547297 * a1 + 1.169079079921588 * a2;
            a2 = a1; a1 = v;
            const double w = y + 1.9891696736297957 * b1 - 0.9891990357870394 * b2, z = w - 2 * b1 + b2;
            b2 = b1; b1 = w; power += z * z;
        }
        out[(size_t) r] = (float) (10 * std::log10 (power / STEP + 1e-12));
    }
    return out;
}

struct Peak { long row; float pitch, size; };   // pitch in semitones, 69 = A at 440 Hz
static std::vector<Peak> peaks (const Floats& x, long rows, double low, double high)
{
    std::vector<Peak> found; Floats window (FRAME), in (FRAME), re (FRAME / 2), im (FRAME / 2), size (FRAME / 2);
    vDSP_hann_window (window.data(), FRAME, 0);
    FFTSetup fft = vDSP_create_fftsetup (LOG2, kFFTRadix2);
    const int from = std::max (1, (int) (low * FRAME / RATE)), to = std::min (FRAME / 2 - 2, (int) (high * FRAME / RATE));
    for (long r = 0; r < rows; ++r)
    {
        const long begin = r * STEP + STEP / 2 - FRAME / 2;
        for (int i = 0; i < FRAME; ++i) { const long p = begin + i; in[(size_t) i] = p >= 0 && p < (long) x.size() ? x[(size_t) p] * window[(size_t) i] : 0.0f; }
        DSPSplitComplex z { re.data(), im.data() };
        vDSP_ctoz ((const DSPComplex*) in.data(), 2, &z, 1, FRAME / 2);
        vDSP_fft_zrip (fft, &z, 1, LOG2, kFFTDirection_Forward);
        im[0] = 0;
        vDSP_zvabs (&z, 1, size.data(), 1, FRAME / 2);
        const float top = *std::max_element (size.begin() + 1, size.end());
        if (top < 1e-2f) continue;
        for (int k = from; k <= to; ++k)
        {
            const float a = size[(size_t) k - 1], b = size[(size_t) k], c = size[(size_t) k + 1];
            if (b <= a || b < c || b < top * 0.08f) continue;
            const float bend = a - 2 * b + c, shift = std::fabs (bend) > 1e-9f ? std::clamp (0.5f * (a - c) / bend, -0.5f, 0.5f) : 0;
            found.push_back ({ r, (float) (69 + 12 * std::log2 ((k + shift) * RATE / (double) FRAME / 440)), b });
        }
    }
    vDSP_destroy_fftsetup (fft);
    return found;
}
static double tuning (const std::vector<Peak>& list, float below)
{
    double x = 0, y = 0;
    for (const Peak& p : list) if (p.pitch < below) { x += p.size * std::cos (2 * M_PI * p.pitch); y += p.size * std::sin (2 * M_PI * p.pitch); }
    return std::atan2 (y, x) / (2 * M_PI);
}
static int note (double pitch) { return (int) (((long) std::llround (pitch) % 12 + 12) % 12); }
static void collect (const std::vector<Peak>& list, double tuned, Floats& to)
{
    for (const Peak& p : list)
    {
        const double pitch = p.pitch - tuned, off = pitch - std::round (pitch);
        to[(size_t) (p.row * 12 + note (pitch))] += (float) ((double) p.size * p.size / (FRAME * (double) FRAME) * std::exp (-0.5 * off * off / 0.04));
    }
}

// The melody, one value per 10 ms (YIN). Only held notes count, because slides and consonants have no clear pitch.
struct Sung { float pitch, size; };
static std::vector<Sung> melody (const Floats& x)
{
    const long half = (long) x.size() / 2;
    Floats y ((size_t) half);
    for (long i = 0; i < half; ++i) y[(size_t) i] = 0.5f * x[(size_t) (2 * i)] + 0.25f * (x[(size_t) (2 * i + 1)] + (i ? x[(size_t) (2 * i - 1)] : 0.0f));
    static constexpr int WINDOW = 640, SHORTEST = 22, LONGEST = 280; static constexpr double HOP = 220.5;
    const long count = std::max (0L, (long) ((half - WINDOW - LONGEST - 2) / HOP));
    std::vector<Sung> all ((size_t) count, Sung { 0, 0 }); Floats same (LONGEST + 2), levels;
    for (long t = 0; t < count; ++t)
    {
        const float* p = &y[(size_t) (t * HOP)];
        float own = 0; vDSP_svesq (p, 1, &own, WINDOW);
        const float level = std::sqrt (own / WINDOW);
        if (level < 1e-4f) continue;
        levels.push_back (level);
        vDSP_conv (p, 1, p, 1, same.data(), 1, LONGEST + 2, WINDOW);
        double other = own, sum = 0, value[LONGEST + 2]; value[0] = 1;
        for (int lag = 1; lag < LONGEST + 2; ++lag)
        {
            other += (double) p[WINDOW + lag - 1] * p[WINDOW + lag - 1] - (double) p[lag - 1] * p[lag - 1];
            const double d = std::max (0.0, own + other - 2 * same[(size_t) lag]); sum += d; value[lag] = sum > 0 ? d * lag / sum : 1;
        }
        int best = 0;
        for (int lag = SHORTEST; lag <= LONGEST; ++lag) if (value[lag] < 0.12) { while (lag < LONGEST && value[lag + 1] < value[lag]) ++lag; best = lag; break; }
        if (! best) { best = (int) (std::min_element (value + SHORTEST, value + LONGEST + 1) - value); if (value[best] > 0.3) continue; }
        const double a = value[best - 1], b = value[best], c = value[best + 1], bend = a - 2 * b + c, lag = best + (std::fabs (bend) > 1e-12 ? std::clamp (0.5 * (a - c) / bend, -0.5, 0.5) : 0);
        all[(size_t) t] = { (float) (69 + 12 * std::log2 (RATE / 2.0 / lag / 440)), level };
    }
    if (levels.empty()) return all;
    std::nth_element (levels.begin(), levels.begin() + (long) (levels.size() * 95 / 100), levels.end());
    const float quiet = levels[levels.size() * 95 / 100] * 0.08f;
    std::vector<Sung> held = all;
    for (long t = 0; t < count; ++t)
    {
        const auto near = [&] (long o) { return o >= 0 && o < count && all[(size_t) o].size > 0 && std::fabs (all[(size_t) o].pitch - all[(size_t) t].pitch) < 0.35f; };
        if (all[(size_t) t].size < quiet || ! near (t - 2) || ! near (t + 2)) held[(size_t) t].size = 0;
    }
    return held;
}

int main()
{
    std::vector<Floats> sound (CHANNELS);
    { Floats part (CHANNELS << 16); size_t got; while ((got = std::fread (part.data(), 4 * CHANNELS, 1 << 16, stdin)) > 0) for (int c = 0; c < CHANNELS; ++c) for (size_t i = 0; i < got; ++i) sound[(size_t) c].push_back (part[i * CHANNELS + (size_t) c]); }
    const long rows = (long) sound[0].size() / STEP;
    if (rows < 20) { std::fprintf (stderr, "The song is too short.\n"); return 1; }
    std::vector<Floats> level (CHANNELS); std::vector<Peak> low, chords; std::vector<Sung> sung;
    std::vector<std::thread> pool;
    for (int c = 0; c < CHANNELS; ++c) pool.emplace_back ([&, c] { level[(size_t) c] = loudness (sound[(size_t) c], rows); });
    pool.emplace_back ([&] { low = peaks (sound[BASS], rows, 35, 400); });
    pool.emplace_back ([&] { chords = peaks (sound[OTHER], rows, 90, 1400); });
    pool.emplace_back ([&] { sung = melody (sound[VOCALS]); });
    for (auto& t : pool) t.join();

    const double tuned = tuning (chords.empty() ? low : chords, 86.4f);
    Floats voice ((size_t) (rows * 12)), bass ((size_t) (rows * 12)), harmony ((size_t) (rows * 12));
    collect (low, tuned, bass); collect (chords, tuned, harmony);
    double x = 0, y = 0;
    for (size_t t = 0; t < sung.size(); ++t)
    {
        const Sung& s = sung[t]; const long row = ((long) t + 2) / 5;
        if (s.size <= 0 || row >= rows) continue;
        x += s.size * std::cos (2 * M_PI * s.pitch); y += s.size * std::sin (2 * M_PI * s.pitch);
        const double pitch = s.pitch - tuned, off = pitch - std::round (pitch);
        voice[(size_t) (row * 12 + note (pitch))] += (float) (s.size * std::exp (-0.5 * off * off / 0.0625));
    }
    const float head[4] = { 1, 20, (float) (tuned * 100), (float) (x || y ? std::atan2 (y, x) / (2 * M_PI) * 100 : tuned * 100) };
    std::fwrite (head, 4, 4, stdout);
    for (long r = 0; r < rows; ++r)
    {
        for (const Floats& l : level) std::fwrite (&l[(size_t) r], 4, 1, stdout);
        for (const Floats* f : { &voice, &bass, &harmony }) std::fwrite (&(*f)[(size_t) (r * 12)], 4, 12, stdout);
    }
    return 0;
}
