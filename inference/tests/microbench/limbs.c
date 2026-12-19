// Accuracy of splitting FP32 activations into integer limbs for Q8_0 dot
// products, on the CPU against a compensated Float64 reference.
//
// A row of a Q8_0 matrix is y = sum_b s_b * sum_{k in b} q_k x_k, with s_b the
// half scale of block b, q_k signed 8-bit values and x_k FP32 activations.
// Compared here, for each kind of activation vector:
//   fp32-engine  the engine's single-position order: lane l takes chunk
//                (l & 3) * 8 of blocks l >> 2, l >> 2 + 8, ...; an 8-term FMA
//                chain from zero, fma(dot, s, total), then a 32-lane butterfly
//                sum (the shape of simd_sum; the hardware's order is not
//                documented)
//   fp16-route   x and q * s rounded to half (the blocked prefill's operands),
//                exact products, FP32 sequential accumulation over K
//   i8xL / i16xL x quantized to a fixed point under one shared exponent per
//                group (blk: the 32 values of a block; vec: the whole vector),
//                split into L signed base-2^8 (or 2^16) digits; integer
//                products exact per block; each limb's block product turned
//                into float and accumulated with fma(P, s * 2^shift, acc_l)
//                over the blocks, the limb accumulators summed low to high
//   h16xL        x scaled per block so that its largest value is in
//                [2^14, 2^15), split into L halves (h0 = half(x), h1 =
//                half(x - h0), ...), products with q exact in FP32, each
//                limb summed over the block in FP32 (sequential; the
//                hardware's order is not documented), then as above
//   f32xi8-blk/8 FP32 activations times int8 (no limbs), FP32 sum per block,
//                fma with the scale into 8 accumulators (see .../8)
//   .../8        the same, with each limb's block results spread over 8
//                accumulators (block b to b % 8, as the engine's lanes stride
//                blocks by 8) and summed pairwise at the end
// Errors are absolute, divided by the RMS of the reference outputs of that
// kind, over every (row, vector) pair: max and RMS.
//
//   cc -O2 -ffp-contract=off -o limbs limbs.c -lm && ./limbs
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint64_t rng = 0x243F6A8885A308D3ull;
static uint64_t next(void) { rng ^= rng << 13; rng ^= rng >> 7; rng ^= rng << 17; return rng; }
static double unif(void) { return (double)(next() >> 11) * 0x1p-53; }
static double gauss(void) { double u = unif() + 1e-300, v = unif(); return sqrt(-2 * log(u)) * cos(2 * M_PI * v); }
static float half_round(float f) { return (float)(_Float16)f; }

enum { ROWS = 512, VECS = 8, MAXK = 12288 };
static int8_t Q[ROWS][MAXK];
static float S[ROWS][MAXK / 32];
static float X[VECS][MAXK];

// Float64 reference with compensated summation (products are exact in Float64:
// 11 + 8 + 24 bits).
static double ref_dot(int r, int v, int k) {
    double sum = 0, c = 0;
    for (int j = 0; j < k; j++) {
        const double t = (double)S[r][j / 32] * Q[r][j] * X[v][j];
        const double y = t - c, s2 = sum + y;
        c = (s2 - sum) - y;
        sum = s2;
    }
    return sum;
}

static float engine_dot(int r, int v, int k) {
    float lane[32];
    for (int l = 0; l < 32; l++) {
        const int chunk = (l & 3) * 8;
        float total = 0;
        for (int b = l >> 2; b < k / 32; b += 8) {
            float d = 0;
            for (int i = 0; i < 8; i++) d = fmaf((float)Q[r][b * 32 + chunk + i], X[v][b * 32 + chunk + i], d);
            total = fmaf(d, S[r][b], total);
        }
        lane[l] = total;
    }
    for (int off = 16; off; off >>= 1) {
        float t[32];
        for (int l = 0; l < 32; l++) t[l] = lane[l] + lane[l ^ off];
        memcpy(lane, t, sizeof t);
    }
    return lane[0];
}

// float x int8 on the matrix unit: FP32 sum per block of 32 (sequential, a
// model of the undocumented hardware order), then fma(P, s, acc) into 8
// accumulators by block b % 8, summed pairwise.
static float f32blk_dot(int r, int v, int k) {
    float acc[8] = {0};
    for (int b = 0; b < k / 32; b++) {
        float p = 0;
        for (int j = b * 32; j < b * 32 + 32; j++) p = fmaf((float)Q[r][j], X[v][j], p);
        acc[b % 8] = fmaf(p, S[r][b], acc[b % 8]);
    }
    for (int w = 4; w; w /= 2)
        for (int i = 0; i < w; i++) acc[i] += acc[i + w];
    return acc[0];
}

static float fp16_dot(int r, int v, int k) {
    float acc = 0;
    for (int j = 0; j < k; j++) acc = fmaf(half_round(X[v][j]), half_round(Q[r][j] * S[r][j / 32]), acc);
    return acc;
}

// Fixed-point limbs. bits = 8 or 16, L limbs, group = 32 or k.
static int64_t DIG[4][MAXK];
static int EXPO[MAXK / 32];   // per group: value = digits * 2^(EXPO - (bits*L - 1))
static long flushed, total_elems;
// T = bits * L - 2: balanced digits reach only about 0.996 * 2^(bits * L - 1),
// so the largest value of a group is kept below 2^(bits * L - 2) (one bit of
// headroom; a power-of-two group factor keeps the factor exact).
static void split_int(int v, int k, int bits, int L, int group) {
    const int T = bits * L - 2;
    const int64_t base = (int64_t)1 << bits, half = base / 2;
    // largest representable magnitude with balanced digits in [-half, half - 1]
    int64_t hi = 0;
    for (int l = 0; l < L; l++) hi = hi * base + (half - 1);
    for (int g = 0; g < k / group; g++) {
        float mx = 0;
        for (int j = g * group; j < (g + 1) * group; j++) mx = fmaxf(mx, fabsf(X[v][j]));
        int e = 0;
        if (mx > 0) frexpf(mx, &e);   // mx < 2^e
        EXPO[g] = e;
        for (int j = g * group; j < (g + 1) * group; j++) {
            int64_t q = (int64_t)llrint(ldexp((double)X[v][j], T - e));
            if (q > hi) q = hi;
            if (q < -hi) q = -hi;
            total_elems++;
            if (q == 0 && X[v][j] != 0) flushed++;
            for (int l = L - 1; l >= 0; l--) {   // l = 0 is the most significant digit
                int64_t d = ((q % base) + base) % base;
                if (d >= half) d -= base;
                DIG[l][j] = d;
                q = (q - d) / base;
            }
        }
    }
}
// nacc = 1: one accumulator per limb, blocks in order; nacc = 8: block b goes
// to accumulator b % 8 (as the engine's lanes stride blocks by 8), then the 8
// are summed pairwise.
static float int_dot(int r, int k, int bits, int L, int group, int nacc) {
    const int T = bits * L - 2;
    float acc[4][8];
    memset(acc, 0, sizeof acc);
    for (int b = 0; b < k / 32; b++) {
        const int g = b * 32 / group;
        for (int l = 0; l < L; l++) {
            int64_t p = 0;
            for (int j = b * 32; j < b * 32 + 32; j++) p += Q[r][j] * DIG[l][j];
            const float f = S[r][b] * ldexpf(1.0f, EXPO[g] - T + bits * (L - 1 - l));
            acc[l][b % nacc] = fmaf((float)p, f, acc[l][b % nacc]);
        }
    }
    float y = 0;
    for (int l = L - 1; l >= 0; l--) {
        for (int w = nacc / 2; w; w /= 2)
            for (int i = 0; i < w; i++) acc[l][i] += acc[l][i + w];
        y += acc[l][0];
    }
    return y;
}

static float HL[3][MAXK];
static int HEXP[MAXK / 32];
static void split_half(int v, int k, int L) {
    for (int b = 0; b < k / 32; b++) {
        float mx = 0;
        for (int j = b * 32; j < b * 32 + 32; j++) mx = fmaxf(mx, fabsf(X[v][j]));
        int e = 0;
        if (mx > 0) frexpf(mx, &e);
        HEXP[b] = 15 - e;   // scaled max in [2^14, 2^15)
        for (int j = b * 32; j < b * 32 + 32; j++) {
            float rest = ldexpf(X[v][j], HEXP[b]);
            for (int l = 0; l < L; l++) { HL[l][j] = half_round(rest); rest -= HL[l][j]; }
        }
    }
}
static float half_dot(int r, int k, int L, int nacc) {
    float acc[3][8];
    memset(acc, 0, sizeof acc);
    for (int b = 0; b < k / 32; b++)
        for (int l = 0; l < L; l++) {
            float p = 0;
            for (int j = b * 32; j < b * 32 + 32; j++) p = fmaf(HL[l][j], (float)Q[r][j], p);
            acc[l][b % nacc] = fmaf(p, S[r][b] * ldexpf(1.0f, -HEXP[b]), acc[l][b % nacc]);
        }
    float y = 0;
    for (int l = L - 1; l >= 0; l--) {
        for (int w = nacc / 2; w; w /= 2)
            for (int i = 0; i < w; i++) acc[l][i] += acc[l][i + w];
        y += acc[l][0];
    }
    return y;
}

// Activation kinds. Magnitudes are assumptions (the notes record none):
static const char *KIND[] = {"normed", "ffn-mid", "outliers", "wide"};
static void make_vector(int kind, int v, int k) {
    for (int j = 0; j < k; j++) {
        double x;
        switch (kind) {
        case 0: x = gauss() * (0.5 + fabs(1 + 0.3 * gauss())); break;   // RMS-normed hidden state times its gain
        case 1: { double g = 2 * gauss(), u = 2 * gauss(); x = g / (1 + exp(-g)) * u; break; } // SiLU(gate) * up
        case 2: x = gauss() * (j % 512 == 7 ? 300.0 : 1.0); break;        // a few massive channels, 300x the rest
        default: x = (next() & 1 ? 1 : -1) * exp2(-20 + 28 * unif()); break; // 2^-20 .. 2^8, log-uniform
        }
        X[v][j] = (float)x;
    }
}

int main(void) {
    const int kk[] = {4096, 12288, 4096, 4096};
    printf("%-9s %-6s %-12s %10s %10s %8s %8s %9s\n", "kind", "K", "method", "max_err", "rms_err", "max/fp32", "rms/fp32", "flushed");
    for (int kind = 0; kind < 4; kind++) {
        const int k = kk[kind];
        for (int r = 0; r < ROWS; r++)
            for (int b = 0; b < k / 32; b++) {
                double w[32], mx = 0;
                for (int i = 0; i < 32; i++) { w[i] = gauss() * 0.02; mx = fmax(mx, fabs(w[i])); }
                const float d = half_round((float)(mx / 127));
                S[r][b] = d;
                for (int i = 0; i < 32; i++) { long q = lrint(w[i] / d); Q[r][b * 32 + i] = (int8_t)(q > 127 ? 127 : q < -127 ? -127 : q); }
            }
        for (int v = 0; v < VECS; v++) make_vector(kind, v, k);
        enum { M = 17, NI = 12 };
        const char *names[M] = {"fp32-engine", "fp16-route", "i8x2-blk", "i8x3-blk", "i8x4-blk", "i8x3-vec", "i8x4-vec",
                                "i16x1-blk", "i16x2-blk", "i16x2-vec", "i8x3-blk/8", "i8x4-blk/8", "h16x2", "h16x3", "h16x2/8", "h16x3/8", "f32xi8-blk/8"};
        double mx[M] = {0}, ss[M] = {0}, yss = 0;
        long fl[M] = {0}, te[M] = {0};
        static double REF[ROWS][VECS];
        for (int v = 0; v < VECS; v++) for (int r = 0; r < ROWS; r++) { REF[r][v] = ref_dot(r, v, k); yss += REF[r][v] * REF[r][v]; }
        const double yrms = sqrt(yss / (ROWS * VECS));
        static float OUT[M][ROWS];
        // bits, limbs, group (0: the whole vector), accumulators per limb
        const int cfg[][4] = {{0}, {0}, {8, 2, 32, 1}, {8, 3, 32, 1}, {8, 4, 32, 1}, {8, 3, 0, 1}, {8, 4, 0, 1},
                              {16, 1, 32, 1}, {16, 2, 32, 1}, {16, 2, 0, 1}, {8, 3, 32, 8}, {8, 4, 32, 8}};
        for (int v = 0; v < VECS; v++) {
            for (int r = 0; r < ROWS; r++) { OUT[0][r] = engine_dot(r, v, k); OUT[1][r] = fp16_dot(r, v, k); OUT[16][r] = f32blk_dot(r, v, k); }
            for (int m = 2; m < NI; m++) {
                const int group = cfg[m][2] ? cfg[m][2] : k;
                flushed = total_elems = 0;
                split_int(v, k, cfg[m][0], cfg[m][1], group);
                fl[m] += flushed; te[m] += total_elems;
                for (int r = 0; r < ROWS; r++) OUT[m][r] = int_dot(r, k, cfg[m][0], cfg[m][1], group, cfg[m][3]);
            }
            for (int L = 2; L <= 3; L++) {
                split_half(v, k, L);
                for (int r = 0; r < ROWS; r++) OUT[NI + L - 2][r] = half_dot(r, k, L, 1);
                for (int r = 0; r < ROWS; r++) OUT[NI + L][r] = half_dot(r, k, L, 8);
            }
            for (int m = 0; m < M; m++)
                for (int r = 0; r < ROWS; r++) {
                    const double e = fabs((double)OUT[m][r] - REF[r][v]) / yrms;
                    if (e > mx[m]) mx[m] = e;
                    ss[m] += e * e;
                }
        }
        for (int m = 0; m < M; m++) {
            const double rms = sqrt(ss[m] / (ROWS * VECS)), rms0 = sqrt(ss[0] / (ROWS * VECS));
            char f[32] = "";
            if (te[m]) snprintf(f, sizeof f, "%.2e", (double)fl[m] / te[m]);
            printf("%-9s %-6d %-12s %10.3e %10.3e %8.3f %8.3f %9s\n", KIND[kind], k, names[m], mx[m], rms, mx[m] / mx[0], rms / rms0, f);
        }
    }
    return 0;
}
