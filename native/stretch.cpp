// Changes the speed and pitch of one stem without moving its hits out of time.
//   shenaniganz-stretch <speed> <semitones> tonal|drums   (stereo 32-bit float at 44.1 kHz, stdin to stdout)
// tonal: Signalsmith Stretch (MIT), the same library and settings as in the DJ program.
// drums: every hit is copied untouched; only the sound between hits is made longer or shorter.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <random>
#include <vector>
#include "platform.h"
#include "signalsmith-stretch.h"

using Audio = std::vector<float>;
static constexpr int RATE = 44100;

static void tonal (const Audio& L, const Audio& R, double speed, double semitones, Audio& outL, Audio& outR)
{
    const long N = (long) L.size(), M = (long) outL.size();
    signalsmith::stretch::SignalsmithStretch<float, std::minstd_rand> st (20251109);   // fixed seed: the same sound every time
    st.presetDefault (2, (float) RATE, false);
    if (semitones != 0) st.setTransposeSemitones ((float) semitones, 8000.0f / RATE);
    const int inLat = st.inputLatency(), outLat = st.outputLatency();
    Audio l, r;
    long fed = 0;
    const auto feed = [&] (long until)
    {
        const long n = std::max (0L, until - fed);
        l.resize ((size_t) n + 1); r.resize ((size_t) n + 1);
        for (long i = 0; i < n; ++i)
        {
            const long p = fed + i;
            l[(size_t) i] = p < N ? L[(size_t) p] : 0.0f;
            r[(size_t) i] = p < N ? R[(size_t) p] : 0.0f;
        }
        fed += n;
        return (int) n;
    };
    float* in[2];
    const int first = feed (std::lround (outLat * speed) + inLat);
    in[0] = l.data(); in[1] = r.data();
    st.outputSeek (in, first);
    for (long o = 0; o < M; o += 512)
    {
        const int count = (int) std::min (512L, M - o);
        const int n = feed (std::lround ((double) (o + count + outLat) * speed) + inLat);
        in[0] = l.data(); in[1] = r.data();
        float* out[2] = { outL.data() + o, outR.data() + o };
        st.process (in, n, out, count);
    }
}

// Sample positions where drum hits begin.
static std::vector<long> findHits (const Audio& mono)
{
    const int H = 44;
    const long n = (long) mono.size() / H;
    std::vector<float> body ((size_t) n), edge ((size_t) n);
    float last = 0, loudest = 0;
    for (long f = 0; f < n; ++f)
    {
        double a = 0, b = 0;
        for (int i = 0; i < H; ++i)
        {
            const float v = mono[(size_t) (f * H + i)], d = v - last;
            last = v; a += v * v; b += d * d;
        }
        body[(size_t) f] = (float) std::sqrt (a / H);
        edge[(size_t) f] = (float) std::sqrt (b / H);
        loudest = std::max (loudest, body[(size_t) f]);
    }
    std::vector<float> rise ((size_t) n, 0.0f);
    const float floor = loudest * 0.004f + 1e-7f;
    for (long f = 14; f < n - 4; ++f)
        for (const auto* e : { &body, &edge })
        {
            float before = 0, now = 0;
            for (int k = 3; k <= 14; ++k) before += (*e)[(size_t) (f - k)];
            for (int k = 0; k < 4; ++k) now = std::max (now, (*e)[(size_t) (f + k)]);
            before /= 12;
            if (now > floor && now > before * 1.8f) rise[(size_t) f] = std::max (rise[(size_t) f], std::log (now / (before + floor)));
        }
    std::vector<long> hits;
    std::vector<float> strength;
    const int gap = 45;
    for (long f = 14; f < n - 4; ++f)
    {
        const float v = rise[(size_t) f];
        if (v <= 0) continue;
        bool top = true;
        for (long k = std::max (0L, f - 8); top && k <= std::min (n - 1, f + 8); ++k)
            top = k < f ? rise[(size_t) k] < v : rise[(size_t) k] <= v;
        if (! top) continue;
        if (! hits.empty() && f * H - hits.back() < gap * H)
        {
            if (v > strength.back() * 1.2f) { hits.back() = f * H; strength.back() = v; }
            continue;
        }
        hits.push_back (f * H);
        strength.push_back (v);
    }
    return hits;
}

static void drums (const Audio& L, const Audio& R, double speed, Audio& outL, Audio& outR)
{
    const long N = (long) L.size(), M = (long) outL.size();
    Audio mono ((size_t) N);
    for (long i = 0; i < N; ++i) mono[(size_t) i] = 0.5f * (L[(size_t) i] + R[(size_t) i]);
    const long PRE = RATE * 3 / 1000, FADE = RATE * 10 / 1000, JOIN = RATE * 2 / 1000, BAND = RATE * 14 / 1000, LOOK = RATE * 7 / 1000;
    std::vector<long> from { 0 };
    for (const long hit : findHits (mono)) if (hit - PRE > from.back() + RATE / 50) from.push_back (hit - PRE);
    from.push_back (N);
    const auto at = [N] (const Audio& a, long i) { return i >= 0 && i < N ? a[(size_t) i] : 0.0f; };

    long src = 0, oldSrc = 0, fade = 0, fadeLength = 1;
    const auto jump = [&] (long to, long over) { oldSrc = src; src = to; fade = fadeLength = over; };
    for (size_t s = 0; s + 1 < from.size(); ++s)
    {
        const long begin = std::lround (from[s] / speed), end = std::min (M, std::lround (from[s + 1] / speed));
        const long length = end - begin, keep = std::min (RATE * 60L / 1000, length * 2 / 5);
        if (src != from[s]) jump (from[s], JOIN);
        const double slope = length > keep ? (double) (from[s + 1] - from[s] - keep) / (double) (length - keep) : 1.0;
        for (long o = begin; o < end; ++o)
        {
            if (o >= begin + keep && fade == 0 && o + FADE < end)
            {
                // The place in the song we should be at. Staying a little behind it means the next hit is never heard early.
                const double want = (double) (from[s] + keep) + (double) (o - begin - keep) * slope;
                const bool ahead = (double) src > want + 1, behind = (double) src < want - (double) BAND;
                if (ahead || behind)
                {
                    const long middle = (long) want - (ahead ? BAND - LOOK : LOOK), low = std::max (0L, middle - LOOK), high = std::min ((long) want, middle + LOOK);
                    long best = middle;
                    double score = -2;
                    for (long to = low; to <= high; ++to)
                    {
                        double xy = 0, xx = 1e-9, yy = 1e-9;
                        for (long i = 0; i < FADE; i += 2)
                        {
                            const double x = at (mono, src + i), y = at (mono, to + i);
                            xy += x * y; xx += x * x; yy += y * y;
                        }
                        const double c = xy / std::sqrt (xx * yy);
                        if (c > score) { score = c; best = to; }
                    }
                    if (best != src) jump (best, FADE);
                }
            }
            float l = at (L, src), r = at (R, src);
            if (fade > 0)
            {
                const float old = (float) fade / (float) (fadeLength + 1);
                l = l * (1 - old) + at (L, oldSrc) * old;
                r = r * (1 - old) + at (R, oldSrc) * old;
                ++oldSrc; --fade;
            }
            outL[(size_t) o] = l; outR[(size_t) o] = r;
            ++src;
        }
    }
}

int main (int count, char** args)
{
    const double speed = count > 1 ? std::atof (args[1]) : 0, semitones = count > 2 ? std::atof (args[2]) : 0;
    if (count != 4 || ! (speed >= 0.4 && speed <= 2.5) || ! (std::fabs (semitones) <= 12))
        return std::fputs ("usage: shenaniganz-stretch <speed 0.4-2.5> <semitones> tonal|drums\n", stderr), 2;
    std::vector<float> raw;
    static float block[1 << 16];
    for (size_t n; (n = std::fread (block, sizeof (float), 1 << 16, stdin)) > 0;) raw.insert (raw.end(), block, block + n);
    const size_t N = raw.size() / 2, M = (size_t) std::llround ((double) N / speed);
    if (N == 0) return std::fputs ("no audio\n", stderr), 1;
    Audio L (N), R (N), outL (M, 0.0f), outR (M, 0.0f);
    for (size_t i = 0; i < N; ++i) { L[i] = raw[2 * i]; R[i] = raw[2 * i + 1]; }
    if (std::strcmp (args[3], "drums") == 0 && semitones == 0) drums (L, R, speed, outL, outR);
    else tonal (L, R, speed, semitones, outL, outR);
    raw.resize (2 * M);
    for (size_t i = 0; i < M; ++i) { raw[2 * i] = outL[i]; raw[2 * i + 1] = outR[i]; }
    return std::fwrite (raw.data(), sizeof (float), raw.size(), stdout) == raw.size() ? 0 : 1;
}
