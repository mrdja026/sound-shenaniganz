#pragma once
// What the helpers need from the computer they run on.
// On a Mac, Apple's Accelerate does the calculations. Elsewhere, or with -DSHENANIGANZ_PORTABLE, the same few functions are written out below.
// They follow Apple's rules exactly (the same scale and the same order of results), and only as far as the helpers use them.

#ifdef _WIN32
// Windows would otherwise change some of the bytes of the sound on its way in and out.
#include <fcntl.h>
#include <io.h>
#include <stdio.h>
static const int binaryInput = _setmode (_fileno (stdin), _O_BINARY), binaryOutput = _setmode (_fileno (stdout), _O_BINARY);
#endif

#if defined(__APPLE__) && ! defined(SHENANIGANZ_PORTABLE)
#include <Accelerate/Accelerate.h>
#else
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>
#if defined(__x86_64__)
#include <cpuid.h>
#endif

using vDSP_Length = unsigned long long;
using vDSP_Stride = long long;
struct DSPComplex { float real, imag; };
struct DSPSplitComplex { float *realp, *imagp; };
enum { kFFTRadix2 = 0, kFFTDirection_Forward = 1 };
enum CBLAS_ORDER { CblasRowMajor = 101 };
enum CBLAS_TRANSPOSE { CblasNoTrans = 111, CblasTrans = 112 };

// ---------- Fourier transform of real sound, 2^log2 samples ----------
struct Twiddles { int log2; std::vector<float> cosine, sine; std::vector<uint32_t> order; };
using FFTSetup = Twiddles*;
inline FFTSetup vDSP_create_fftsetup (vDSP_Length log2, int)
{
    const uint32_t size = 1u << log2, half = size / 2;
    auto* f = new Twiddles { (int) log2, std::vector<float> (half), std::vector<float> (half), std::vector<uint32_t> (half) };
    for (uint32_t i = 0; i < half; ++i)
    {
        const double angle = -2 * 3.14159265358979323846 * i / size;
        f->cosine[i] = (float) std::cos (angle); f->sine[i] = (float) std::sin (angle);
        for (uint32_t bit = 1, mirror = half >> 1; bit < half; bit <<= 1, mirror >>= 1) if (i & bit) f->order[i] |= mirror;
    }
    return f;
}
inline void vDSP_destroy_fftsetup (FFTSetup f) { delete f; }
// Even samples go to the real part and odd samples to the imaginary part.
inline void vDSP_ctoz (const DSPComplex* from, vDSP_Stride, const DSPSplitComplex* to, vDSP_Stride, vDSP_Length n)
{
    for (vDSP_Length i = 0; i < n; ++i) { to->realp[i] = from[i].real; to->imagp[i] = from[i].imag; }
}
// The result is twice the usual size, with the highest frequency stored as the imaginary part of the first one.
inline void vDSP_fft_zrip (FFTSetup f, const DSPSplitComplex* z, vDSP_Stride, vDSP_Length, int)
{
    const uint32_t n = (uint32_t) f->order.size(), whole = 2 * n;
    float *re = z->realp, *im = z->imagp;
    for (uint32_t i = 0; i < n; ++i) if (const uint32_t k = f->order[i]; k > i) { std::swap (re[i], re[k]); std::swap (im[i], im[k]); }
    std::vector<float> c (n / 2 + 1), s (n / 2 + 1);
    for (uint32_t half = 1; half < n; half *= 2)
    {
        const uint32_t step = whole / (2 * half);
        for (uint32_t k = 0; k < half; ++k) { c[k] = f->cosine[k * step]; s[k] = f->sine[k * step]; }
        for (uint32_t at = 0; at < n; at += 2 * half)
        {
            float *ar = re + at, *ai = im + at, *br = ar + half, *bi = ai + half;
            for (uint32_t k = 0; k < half; ++k)
            {
                const float x = br[k] * c[k] - bi[k] * s[k], y = br[k] * s[k] + bi[k] * c[k];
                br[k] = ar[k] - x; bi[k] = ai[k] - y; ar[k] += x; ai[k] += y;
            }
        }
    }
    const float first = re[0];
    re[0] = 2 * (first + im[0]); im[0] = 2 * (first - im[0]);
    for (uint32_t k = 1; k <= n / 2; ++k)
    {
        const uint32_t m = n - k;
        const float er = re[k] + re[m], ei = im[k] - im[m], dr = im[k] + im[m], di = re[m] - re[k];
        const float x = dr * f->cosine[k] - di * f->sine[k], y = dr * f->sine[k] + di * f->cosine[k];
        re[k] = er + x; im[k] = ei + y; re[m] = er - x; im[m] = y - ei;
    }
}

// ---------- Small helpers ----------
inline void vDSP_zvabs (const DSPSplitComplex* z, vDSP_Stride, float* y, vDSP_Stride, vDSP_Length n)
{
    for (vDSP_Length i = 0; i < n; ++i) y[i] = std::sqrt (z->realp[i] * z->realp[i] + z->imagp[i] * z->imagp[i]);
}
inline void vDSP_hann_window (float* w, vDSP_Length n, int)
{
    for (vDSP_Length i = 0; i < n; ++i) w[i] = (float) (0.5 - 0.5 * std::cos (2 * 3.14159265358979323846 * (double) i / (double) n));
}
inline void vDSP_svesq (const float* x, vDSP_Stride, float* sum, vDSP_Length n)
{
    float s[8] = {};
    vDSP_Length i = 0;
    for (; i + 8 <= n; i += 8) for (int k = 0; k < 8; ++k) s[k] += x[i + (vDSP_Length) k] * x[i + (vDSP_Length) k];
    for (; i < n; ++i) s[0] += x[i] * x[i];
    *sum = ((s[0] + s[1]) + (s[2] + s[3])) + ((s[4] + s[5]) + (s[6] + s[7]));
}
// How much the sound resembles itself a little later: y[i] = sum of x[i + k] * f[k].
inline void vDSP_conv (const float* x, vDSP_Stride, const float* f, vDSP_Stride, float* y, vDSP_Stride, vDSP_Length count, vDSP_Length length)
{
    for (vDSP_Length i = 0; i < count; ++i)
    {
        float s[8] = {};
        vDSP_Length k = 0;
        for (; k + 8 <= length; k += 8) for (vDSP_Length j = 0; j < 8; ++j) s[j] += x[i + k + j] * f[k + j];
        for (; k < length; ++k) s[0] += x[i + k] * f[k];
        y[i] = ((s[0] + s[1]) + (s[2] + s[3])) + ((s[4] + s[5]) + (s[6] + s[7]));
    }
}
// e to the power of every value, close to the last digit.
inline void vvexpf (float* y, const float* x, const int* count)
{
    for (int i = 0; i < *count; ++i)
    {
        const float v = std::min (88.0f, std::max (-87.0f, x[i])), turns = v * 1.44269504f, whole = (float) (int) (turns + (turns < 0 ? -0.5f : 0.5f));
        const float r = v - whole * 0.693147181f;
        const float p = 1 + r * (1 + r * (0.5f + r * (0.166666667f + r * (0.0416666667f + r * (0.00833333333f + r * 0.00138888889f)))));
        const uint32_t bits = (uint32_t) ((int) whole + 127) << 23;
        float scale; std::memcpy (&scale, &bits, 4);
        y[i] = p * scale;
    }
}

// ---------- Multiplying tables of numbers ----------
namespace tables
{
typedef float Eight __attribute__ ((vector_size (32)));
static constexpr int WIDE = 16, HIGH = 6, DEEP = 256;

#define SHENANIGANZ_INLINE inline __attribute__ ((always_inline))
template <int ROWS> static SHENANIGANZ_INLINE void rows (int depth, const float* a, long long aNext, const float* b, float* c, long long cNext, int wide)
{
    Eight sum[ROWS][2] = {};
    for (int p = 0; p < depth; ++p, b += WIDE)
    {
        Eight left, right; std::memcpy (&left, b, 32); std::memcpy (&right, b + 8, 32);
        for (int r = 0; r < ROWS; ++r) { const float one = a[r * aNext + p]; const Eight v = { one, one, one, one, one, one, one, one }; sum[r][0] += v * left; sum[r][1] += v * right; }
    }
    for (int r = 0; r < ROWS; ++r)
    {
        float out[WIDE]; std::memcpy (out, sum[r], sizeof (out));
        for (int j = 0; j < wide; ++j) c[r * cNext + j] += out[j];
    }
}
static SHENANIGANZ_INLINE void strip (int count, int depth, const float* a, long long aNext, const float* b, float* c, long long cNext, int wide)
{
    int r = 0;
    for (; r + HIGH <= count; r += HIGH) rows<HIGH> (depth, a + r * aNext, aNext, b, c + r * cNext, cNext, wide);
    for (; r < count; ++r) rows<1> (depth, a + r * aNext, aNext, b, c + r * cNext, cNext, wide);
}
static void plain (int count, int depth, const float* a, long long aNext, const float* b, float* c, long long cNext, int wide) { strip (count, depth, a, aNext, b, c, cNext, wide); }
#if defined(__x86_64__)
// Processors since about 2013 do this several times faster.
__attribute__ ((target ("avx2,fma"))) static void fast (int count, int depth, const float* a, long long aNext, const float* b, float* c, long long cNext, int wide) { strip (count, depth, a, aNext, b, c, cNext, wide); }
static bool modern()
{
    unsigned a = 0, b = 0, c = 0, d = 0, low = 0, high = 0;
    if (! __get_cpuid (1, &a, &b, &c, &d) || ! (c & (1u << 27)) || ! (c & (1u << 12))) return false;
    __asm__ ("xgetbv" : "=a" (low), "=d" (high) : "c" (0));
    return (low & 6) == 6 && __get_cpuid_count (7, 0, &a, &b, &c, &d) && (b & (1u << 5));
}
static const auto multiply = modern() ? fast : plain;
#else
static const auto multiply = plain;
#endif
}
// c = a * b + (0 or 1) * c, where b can be given turned on its side.
inline void cblas_sgemm (CBLAS_ORDER, CBLAS_TRANSPOSE, CBLAS_TRANSPOSE turned, int count, int columns, int depth, float, const float* a, int aNext, const float* b, int bNext, float keep, float* c, int cNext)
{
    using namespace tables;
    if (keep == 0) for (int r = 0; r < count; ++r) std::fill (c + (long long) r * cNext, c + (long long) r * cNext + columns, 0.0f);
    static thread_local std::vector<float> packed;
    packed.resize ((size_t) (DEEP * WIDE));
    for (int from = 0; from < depth; from += DEEP)
    {
        const int deep = std::min (DEEP, depth - from);
        for (int column = 0; column < columns; column += WIDE)
        {
            const int wide = std::min (WIDE, columns - column);
            if (wide < WIDE) std::fill (packed.begin(), packed.end(), 0.0f);
            for (int p = 0; p < deep; ++p) for (int j = 0; j < wide; ++j)
                packed[(size_t) (p * WIDE + j)] = turned == CblasTrans ? b[(long long) (column + j) * bNext + from + p] : b[(long long) (from + p) * bNext + column + j];
            multiply (count, deep, a + from, aNext, packed.data(), c + column, cNext, wide);
        }
    }
}
// The same for a single row, written out because the result replaces what was there.
inline void vDSP_mmul (const float* a, vDSP_Stride, const float* b, vDSP_Stride, float* c, vDSP_Stride, vDSP_Length count, vDSP_Length columns, vDSP_Length depth)
{
    cblas_sgemm (CblasRowMajor, CblasNoTrans, CblasNoTrans, (int) count, (int) columns, (int) depth, 1, a, (int) depth, b, (int) columns, 0, c, (int) columns);
}
#endif
