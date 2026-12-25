// wall_stage_dsp.hpp - the acoustic stage: stereo in, stereo out, on the audio device's own thread.
// Portable C++20 port of StageFilter + WallStageDSP in desktop/mac/HouseDesktop.swift. The places, feeds, delays,
// filter settings and the order of the arithmetic are the same, and on one machine both give the same samples, bit
// for bit. Change one only together with the other. Not for /fp:fast or -ffast-math (it relies on isfinite).
#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

// Swift never fuses a * b + c. Doing so here moves the low, narrow filters measurably far (up to 0.04 of full scale) from the original.
#if defined(__clang__)
#pragma STDC FP_CONTRACT OFF
#elif defined(_MSC_VER)
#pragma fp_contract(off)
#endif

namespace house {

/// What the house asks of the wall page's sound (audio-stage.js, action 'audioStage').
struct WallStageRequest {
    std::string mode = "headphones";      ///< headphones | speakers
    std::string preset = "cinema";        ///< cinema | studio | hifi | vocal | night
    std::string device = "flat";          ///< what the sound comes out of: flat | airpods | overear | macbook
    std::string depth = "wide";           ///< how far out of the head the room reaches: natural | wide | imax
    bool hall = false;
    double yaw = 0.0;                     ///< 0 looks north (-z), + turns right
    double x = 0.0;
    double z = 1.5;
    bool playing = false;
    bool meters = false;
    std::string source = "web";           ///< whose sound is tapped: web | music | netease

    bool operator==(const WallStageRequest&) const = default;

    static bool is_mode(std::string_view v) { return one_of(v, {"headphones", "speakers"}); }
    static bool is_preset(std::string_view v) { return one_of(v, {"cinema", "studio", "hifi", "vocal", "night"}); }
    static bool is_device(std::string_view v) { return one_of(v, {"flat", "airpods", "overear", "macbook"}); }
    static bool is_depth(std::string_view v) { return one_of(v, {"natural", "wide", "imax"}); }
    static bool is_source(std::string_view v) { return one_of(v, {"web", "music", "netease"}); }

private:
    static bool one_of(std::string_view v, std::initializer_list<std::string_view> all) {
        return std::find(all.begin(), all.end(), v) != all.end();
    }
};

/// One second-order filter (the Audio EQ Cookbook, transposed direct form II).
class StageFilter {
public:
    enum class Kind { lowpass, highpass, peak, low_shelf, high_shelf };

    void tune(Kind kind, float hz, float rate, float q = 0.7071f, float gain = 0.0f) noexcept {
        const float w = 2.0f * kPi * std::min<float>(hz, rate * 0.45f) / rate;
        const float c = std::cos(w), s = std::sin(w);
        const float alpha = s / (2.0f * q);
        const float a = std::pow(10.0f, gain / 40.0f);
        float n0 = 1, n1 = 0, n2 = 0, d0 = 1, d1 = 0, d2 = 0;
        switch (kind) {
        case Kind::lowpass:
            n1 = 1.0f - c; n0 = n1 / 2.0f; n2 = n0;
            d0 = 1.0f + alpha; d1 = -2.0f * c; d2 = 1.0f - alpha;
            break;
        case Kind::highpass:
            n1 = -(1.0f + c); n0 = -n1 / 2.0f; n2 = n0;
            d0 = 1.0f + alpha; d1 = -2.0f * c; d2 = 1.0f - alpha;
            break;
        case Kind::peak:
            n0 = 1.0f + alpha * a; n1 = -2.0f * c; n2 = 1.0f - alpha * a;
            d0 = 1.0f + alpha / a; d1 = n1; d2 = 1.0f - alpha / a;
            break;
        case Kind::low_shelf:
        case Kind::high_shelf: {
            const float k = kind == Kind::low_shelf ? c : -c;         // the high shelf is the low one mirrored
            const float sign = kind == Kind::low_shelf ? 1.0f : -1.0f;
            const float root = 2.0f * std::sqrt(a) * alpha;
            const float up = a + 1.0f, down = a - 1.0f;
            n0 = a * (up - down * k + root);
            n1 = sign * 2.0f * a * (down - up * k);
            n2 = a * (up - down * k - root);
            d0 = up + down * k + root;
            d1 = sign * -2.0f * (down + up * k);
            d2 = up + down * k - root;
            break;
        }
        }
        b0_ = n0 / d0; b1_ = n1 / d0; b2_ = n2 / d0;
        a1_ = d1 / d0; a2_ = d2 / d0;
    }

    float run(float x) noexcept {
        const float y = b0_ * x + z1_;
        z1_ = b1_ * x - a1_ * y + z2_;
        z2_ = b2_ * x - a2_ * y;
        return y;
    }

    /// Pi rounded towards zero, as Swift's Float.pi (std::numbers rounds up).
    static constexpr float kPi = 0x1.921fb4p+1f;

private:
    float b0_ = 1, b1_ = 0, b2_ = 0, a1_ = 0, a2_ = 0;
    float z1_ = 0, z2_ = 0;
};

/// All memory is taken in the constructor. The audio thread never allocates and never waits: settings and meters
/// cross over through one small mailbox that it only ever *tries* to open; if the control side holds it for those
/// few nanoseconds, the audio thread looks again one callback later.
///
/// Threads: process_interleaved() from one audio thread, set() and read() from any other.
class WallStageDSP {
public:
    static constexpr int kSpeakers = 19, kFilters = 55, kMeters = 9;
    static constexpr float kCeiling = 0.891f;                     ///< -1 dBTP

    struct Reading {
        std::int64_t callbacks = 0;              ///< since the start
        std::int64_t inputs = 0;                 ///< of these, how many brought sound buffers
        float peak = 0;                          ///< the loudest input sample since the last reading
        std::array<float, kMeters> levels{};     ///< RMS: L, R, C, LFE, side, rear, top, west and east gallery
    };

    /// `live` false: a probe. It listens for the first real sample and plays nothing.
    WallStageDSP(double rate, bool live, const WallStageRequest& request)
        : rate_(static_cast<float>(clamp(rate, 8000.0, 192000.0, 48000.0))), live_(live) {
        const double wide = static_cast<double>(rate_);
        for (std::size_t i = 0; i < 4; ++i) {
            tail_length_[i] = std::min<int>(kRing - 1, static_cast<int>(std::round(kTailPrimes[i] * wide / 48000.0)));
        }
        for (std::size_t i = 0; i < kReflections.size(); ++i) {
            tap_delay_[i] = static_cast<int>(kReflections[i] / 1000.0 * wide);
            tap_gain_[i] = kReflectionSigns[i % 16] * static_cast<float>(std::exp(-kReflections[i] / 30.0));
        }
        const float r = rate_;
        using Kind = StageFilter::Kind;
        filters_[3].tune(Kind::peak, 3100.0f, r, 1.1f, 2.2f);
        filters_[4].tune(Kind::highpass, 145.0f, r);
        filters_[5].tune(Kind::lowpass, 7500.0f, r);
        filters_[6].tune(Kind::lowpass, 6500.0f, r);
        for (std::size_t side = 0; side < 2; ++side) {
            filters_[37 + side].tune(Kind::lowpass, 7500.0f, r);
            filters_[39 + side].tune(Kind::highpass, 65.0f, r);
            filters_[51 + side].tune(Kind::highpass, 20.0f, r);
            filters_[7 + side].tune(Kind::highpass, 1100.0f, r);
            filters_[9 + side].tune(Kind::lowpass, 11500.0f, r);
            filters_[14 + side].tune(Kind::highpass, 180.0f, r);
            filters_[16 + side].tune(Kind::highpass, 34.0f, r);
            filters_[18 + side].tune(Kind::peak, 240.0f, r, 1.0f, -1.8f);
            filters_[20 + side].tune(Kind::peak, 3200.0f, r, 0.9f, 1.8f);
            filters_[22 + side].tune(Kind::peak, 58.0f, r, 0.9f, 2.0f);
        }
        // Before the device starts nobody else reads these: begin exactly where the listener stands.
        fill(aim_, request);
        now_ = aim_;
        mail_ = aim_;
        retune();
    }
    WallStageDSP(const WallStageDSP&) = delete;
    WallStageDSP& operator=(const WallStageDSP&) = delete;

    [[nodiscard]] double rate() const noexcept { return static_cast<double>(rate_); }
    [[nodiscard]] bool live() const noexcept { return live_; }

    // MARK: control side

    void set(const WallStageRequest& request) {
        Block wanted{};
        fill(wanted, request);
        const Hold hold(lock_);                         // this side may wait; the audio thread only tries
        mail_ = wanted;
        shared_.fresh = true;
    }

    /// Everything measured since the last call.
    [[nodiscard]] Reading read() noexcept {
        Reading out;
        const Hold hold(lock_);
        out.callbacks = shared_.callbacks;
        out.inputs = shared_.inputs;
        out.peak = shared_.peak;
        for (std::size_t i = 0; i < out.levels.size(); ++i) {
            out.levels[i] = shared_.frames > 0 ? std::sqrt(shared_energy_[i] / static_cast<float>(shared_.frames)) : 0.0f;
            shared_energy_[i] = 0;
        }
        shared_.peak = 0;
        shared_.frames = 0;
        return out;
    }

    /// The seven levels audio-stage.js takes. The hall has no side or rear pair: those two places carry its
    /// west and east gallery, so the raw nine must not be sent as they are.
    [[nodiscard]] static std::array<float, 7> page_levels(const Reading& raw, const WallStageRequest& request) noexcept {
        const auto& v = raw.levels;
        if (request.mode == "speakers") return {v[0], v[1], 0, 0, 0, 0, 0};
        if (request.hall) return {v[0], v[1], 0, v[3], v[7], v[8], 0};
        return {v[0], v[1], v[2], v[3], v[4], v[5], v[6]};
    }

    // MARK: audio thread

    /// One device callback. `in` may be null (nothing captured); `out_stereo` may be null for a probe.
    /// The first two channels are used, a mono input feeds both sides. `in` and `out_stereo` may be the same
    /// stereo buffer. The output is always written in full.
    void process_interleaved(const float* in, int in_channels, float* out_stereo, int frames) noexcept {
        frames = std::max<int>(frames, 0);
        state_.callbacks += 1;
        const bool fed = in != nullptr && in_channels > 0;
        if (fed) {
            state_.inputs += 1;
            process(in, in_channels, frames, live_ ? out_stereo : nullptr);
        }
        if (out_stereo != nullptr && !(fed && live_)) std::fill_n(out_stereo, static_cast<std::size_t>(frames) * 2, 0.0f);

        if (lock_.test_and_set(std::memory_order_acquire)) return;
        if (shared_.fresh) {
            aim_ = mail_;
            shared_.fresh = false;
        }
        shared_.callbacks = state_.callbacks;
        shared_.inputs = state_.inputs;
        shared_.peak = std::max<float>(shared_.peak, state_.peak);
        shared_.frames += state_.frames;
        for (std::size_t i = 0; i < energy_.size(); ++i) { shared_energy_[i] += energy_[i]; energy_[i] = 0; }
        lock_.clear(std::memory_order_release);
        state_.peak = 0;
        state_.frames = 0;
    }

private:
    /// Places in the parameter block: 19 speakers of six values, then these.
    /// `device` starts 14 values (see device_curve); `feedback` starts four, one per line of the diffuse tail;
    /// `bounce` starts six: two delays, then each wall's left and right level.
    enum Param : std::size_t {
        kHead = 114, kSpeakerMix = 115, kTheatre = 116, kControl = 117, kWalls = 118, kWidth = 119, kSub = 120, kPost = 121,
        kWarm = 122, kLow = 123, kMud = 124, kPresence = 125, kAir = 126, kAirHz = 127, kClean = 128,
        kCross = 129, kWallHz = 130, kSubBell = 131, kSubBoost = 132, kDevice = 133,
        kFeedback = 147,
        kThreshold = 151, kSlope = 152, kKnee = 153, kAttack = 154, kRelease = 155, kBounce = 156,
        /// The one-pole coefficient of the doorway low-pass heard from outside the hall; 1 = indoors, no filter.
        kOuter = 162, kCount = 163
    };
    using Block = std::array<float, kCount>;
    static constexpr int kRing = 16384, kMask = kRing - 1, kRings = 11, kChunk = 128, kLookAhead = 64;

    struct Speaker { double x, y, z; int ring; double feed, late; };
    /// Cinema: L R C Ls Rs Lb Rb Tfl Tfr Trl Trr. Hall: the overhead screen's pair, the console's, the gallery's four.
    /// (x, y, z, ring, feed, own delay in ms): the same places and feeds as audio-stage.js.
    static constexpr std::array<Speaker, kSpeakers> kPlaces{{
        {-6.8, 1.55, -4.55, 0, 0.82, 0}, {6.8, 1.55, -4.55, 1, 0.82, 0}, {0, 0.48, -4.64, 2, 0.88, 0},
        {-11.4, 2.45, 1.6, 3, 1.35, 11}, {11.4, 2.45, 1.6, 3, -1.35, 14},
        {-3.4, 2.55, 5.55, 4, 1.15, 19}, {3.4, 2.55, 5.55, 4, -1.15, 23},
        {-4.1, 4.75, -1.6, 5, 1, 15}, {4.1, 4.75, -1.6, 6, 1, 18}, {-4.1, 4.75, 2.0, 5, 1, 21}, {4.1, 4.75, 2.0, 6, 1, 24},
        {-4.8, 5.2, -7.2, 0, 0.9, 0}, {4.8, 5.2, -7.2, 1, 0.9, 0},
        {6.05, 1.0, 18.22, 0, 0.9, 0}, {6.05, 1.0, 19.58, 1, 0.9, 0},
        {-5.7, 4.1, -5.5, 9, 0.44, 14}, {5.7, 4.1, -5.5, 10, 0.44, 17}, {-5.7, 4.1, 13.5, 9, 0.44, 20}, {5.7, 4.1, 13.5, 10, 0.44, 23},
    }};
    /// Early reflections in ms, left ear then right ear: a damped theatre, then a tight control room.
    static constexpr std::array<double, 32> kReflections{
        18.3, 22.9, 27.1, 31.7, 36.3, 41.1, 46.7, 51.3, 19.1, 23.7, 28.7, 33.3, 37.9, 43.1, 48.3, 51.9,
        12.1, 13.7, 15.3, 17.3, 19.1, 21.7, 24.1, 26.3, 12.7, 14.3, 16.1, 17.9, 20.3, 22.3, 24.7, 26.9,
    };
    static constexpr std::array<float, 16> kReflectionSigns{1, -1, -1, 1, -1, 1, 1, -1, -1, 1, -1, -1, 1, 1, -1, 1};
    /// The diffuse tail: four delay lines (samples at 48 kHz, primes) that feed each other, 22 ms after the direct sound.
    static constexpr std::array<double, 4> kTailPrimes{1409, 1783, 2111, 2557};
    /// How loud the few early taps and the tail are in the room's wet level: together about the browser's convolver.
    static constexpr float kEarlyShare = 0.25f, kTailShare = 0.48f;
    /// Far beyond any real signal (+36 dBFS). Not in the Swift original: one absurd sample would otherwise turn the
    /// compressor's memory infinite and leave the stage silent for good.
    static constexpr float kSane = 64.0f;

    struct Shared { bool fresh = false; std::int64_t callbacks = 0, inputs = 0, frames = 0; float peak = 0; };
    struct State {
        int write = 0;
        std::int64_t callbacks = 0, inputs = 0, frames = 0;
        float peak = 0;
        float fade = 0;
        float loud = 0, cut = 0, squeeze = 1;           // compressor: mean square, dB, gain
        float hold_gain = 1;                            // what `squeeze` is heading for
        float limit = 1, ceiling = 1;                   // limiter
        int hold = 0;
        int ahead = 0;
        bool ringing = false;                           // the diffuse tail holds sound
        float l1 = 0, l2 = 0, l3 = 0, r1 = 0, r2 = 0, r3 = 0;
        float far_l = 0, far_l2 = 0, far_r = 0, far_r2 = 0;     // the hall heard from outside
    };

    /// The control side's way into the mailbox.
    class Hold {
    public:
        explicit Hold(std::atomic_flag& flag) noexcept : flag_(flag) {
            while (flag_.test_and_set(std::memory_order_acquire)) std::this_thread::yield();
        }
        ~Hold() { flag_.clear(std::memory_order_release); }
        Hold(const Hold&) = delete;
        Hold& operator=(const Hold&) = delete;
    private:
        std::atomic_flag& flag_;
    };

    struct Tone {
        double low = 0.0, mud = 0.0, presence = 0.0, air = 0.0, air_hz = 10000.0, sub = 0.0, clean = 18.0;
        double threshold = 0.0, ratio = 1.0, knee = 0.0, attack = 0.003, release = 0.25, post = 0.0;
    };
    static Tone tone_for(std::string_view preset) noexcept {
        if (preset == "studio") return {.low = 0, .mud = -1.4, .presence = 1.5, .air = 1.9, .air_hz = 9500, .sub = 0.6, .clean = 28,
                                        .threshold = -14, .ratio = 2, .knee = 12, .attack = 0.015, .release = 0.18, .post = 0.8};
        if (preset == "hifi") return {.low = 1, .mud = -0.6, .presence = 0, .air = 1.2, .sub = 1.5};
        if (preset == "vocal") return {.low = -2, .mud = -2, .presence = 3.5, .air = 0.5, .sub = -1};
        if (preset == "night") return {.low = -3, .mud = -1, .presence = 2, .air = 0, .sub = -2.5,
                                       .threshold = -18, .ratio = 4.5, .knee = 12, .attack = 0.006, .release = 0.28, .post = -3.5};
        return {.low = 1.5, .mud = -0.5, .presence = 0.5, .air = 0, .sub = 1.4};
    }

    /// The output device's correction, the same table as audio-stage.js: how much of the 65 Hz high-pass (0 or 1),
    /// low shelf (Hz, dB), three bells (Hz, Q, dB each), high shelf (Hz, dB).
    static std::array<double, 14> device_curve(std::string_view name) noexcept {
        if (name == "airpods") return {0, 45, 1.6, 280, 1.1, -2.0, 3000, 1.2, 1.5, 5800, 2.2, -1.4, 11500, 2.2};
        if (name == "overear") return {0, 50, 1.2, 240, 1.0, -1.5, 3200, 1.1, 1.4, 5800, 2.2, 0, 10500, 1.6};
        if (name == "macbook") return {1, 45, 0, 110, 1.2, 2.4, 340, 1.2, -2.2, 3400, 1.1, 1.8, 9000, 1.4};
        return {0, 45, 0, 280, 1.1, 0, 3000, 1.2, 0, 5800, 2.2, 0, 11500, 0};
    }

    static double clamp(double v, double low, double high, double fallback) noexcept {
        return std::isfinite(v) ? std::max<double>(low, std::min<double>(high, v)) : fallback;
    }
    static double distance(double x, double y, double z) noexcept { return std::sqrt(x * x + y * y + z * z); }

    /// Everything that needs trigonometry happens here, off the audio thread.
    void fill(Block& p, const WallStageRequest& request) const noexcept {
        constexpr double pi = 3.141592653589793;
        const auto put = [&p](std::size_t at, double v) { p[at] = static_cast<float>(v); };
        const bool hall = request.hall, headphones = request.mode == "headphones";
        const double rate = static_cast<double>(rate_);
        // The ranges HouseDesktop.swift accepts from the page.
        const double yaw = clamp(request.yaw, -7, 7, 0), at_x = clamp(request.x, -60, 60, 0), at_z = clamp(request.z, -60, 60, 1.5);
        const double ear_height = 1.7, right_x = std::cos(yaw), right_z = std::sin(yaw);
        double stage = 1.0, console = 0.0;
        if (hall) {                                                // the console joins in only close to it, at equal power
            const double from_desk = distance(at_x - 6.05, ear_height - 1.0, at_z - 18.9);
            const double t = std::max<double>(0, std::min<double>(1, 1 - from_desk / 5.5));
            console = 0.55 * t * t * (3 - 2 * t);
            stage = std::sqrt(1 - console * console);
        }
        // Outside the front doors the hall falls away, silent 28 m out, duller all the way; its room sound is
        // gone after 8 m. The same curve as audio-stage.js.
        double out_gain = 1.0, out_room = 1.0, outer = 1.0;
        if (hall && at_z > 21.5) {
            const double ox = at_x * 0.65, oz = at_z - 21.5;
            const double out_dist = std::sqrt(ox * ox + oz * oz);
            const double out_ratio = std::max<double>(0, std::min<double>(1, out_dist / 28.0));
            out_gain = out_ratio >= 1 ? 0 : std::pow(1 - out_ratio, 1.85) * std::cos(out_ratio * pi * 0.5);
            const double out_cutoff = 20000 * std::pow(650.0 / 20000, std::pow(out_ratio, 0.72));
            out_room = std::max<double>(0, 1 - out_dist / 8);
            outer = 1 - std::exp(-2 * pi * std::min<double>(out_cutoff, rate * 0.45) / rate);
        }
        put(kOuter, outer);
        // How far the room reaches out of the head: the wet level, and everything that is not in front.
        const bool natural = request.depth == "natural", imax = request.depth == "imax";
        const double wet = (natural ? 0.62 : imax ? 1.45 : 1.0) * out_room;
        const double around = natural ? 0.80 : imax ? 1.32 : 1.0;
        for (std::size_t i = 0; i < kPlaces.size(); ++i) {
            const Speaker& speaker = kPlaces[i];
            const double dx = speaker.x - at_x, dy = speaker.y - ear_height, dz = speaker.z - at_z;
            const double away = std::max<double>(0.3, distance(dx, dy, dz));
            const double lateral = std::max<double>(-1, std::min<double>(1, (dx * right_x + dz * right_z) / away));
            const double front = (dx * right_z - dz * right_x) / away;
            const double reference = hall ? 7.0 : 4.2, rolloff = hall ? 0.42 : 0.55, limit = hall ? 50.0 : 40.0;
            const double level = reference / (reference + rolloff * (std::min<double>(limit, std::max<double>(reference, away)) - reference));
            double gain = speaker.feed * level * (hall ? 0.6 : 0.5);
            if (i == 11 || i == 12) gain *= stage;
            else if (i == 13 || i == 14) gain *= console;
            if ((i >= 3 && i <= 10) || i >= 15) gain *= around;
            if ((i >= 11) != hall) gain = 0;
            // Woodworth: the far ear hears a sphere's detour later, softer and darker.
            const double angle = std::asin(lateral), detour = 0.0875 / 343 * (angle + std::sin(angle));
            const double behind = 1 - 0.50 * std::max<double>(0, -front);
            for (std::size_t ear = 0; ear < 2; ++ear) {
                const double shade = std::max<double>(0, ear == 0 ? lateral : -lateral);        // how far this ear is turned away
                const double lit = std::max<double>(0, ear == 0 ? -lateral : lateral);
                const double late = speaker.late / 1000 + std::max<double>(0, ear == 0 ? detour : -detour);
                const double cutoff = std::min<double>(18000 * std::pow(3000.0 / 18000, shade) * behind, rate * 0.45);
                put(i * 6 + ear, gain * (1 + 0.18 * lit - 0.58 * shade));      // 9 dB between the ears
                put(i * 6 + 2 + ear, late * rate + 2);
                put(i * 6 + 4 + ear, 1 - std::exp(-2 * pi * cutoff / rate));
            }
        }
        const Tone tone = tone_for(request.preset);
        const bool studio = request.preset == "studio";
        put(kHead, headphones ? 1 : 0);
        put(kSpeakerMix, headphones ? 0 : 0.88);
        put(kTheatre, headphones && !studio ? (hall ? 0.27 : 0.25) * wet : 0);
        put(kControl, headphones && studio ? 0.16 * wet : 0);
        // Each line of the tail loses 60 dB in the room's own decay time.
        const double decay = studio ? 0.30 : hall ? 0.82 : 0.64;
        for (std::size_t i = 0; i < 4; ++i) put(kFeedback + i, std::pow(10.0, -3 * static_cast<double>(tail_length_[i]) / (decay * rate)));
        put(kWidth, hall ? 1.10 : 1.14);
        put(kSub, (hall ? 0.72 : 0.60) * std::pow(10.0, tone.sub / 20));
        put(kLow, tone.low); put(kMud, tone.mud);
        put(kPresence, tone.presence); put(kAir, tone.air);
        put(kAirHz, tone.air_hz); put(kClean, tone.clean);
        put(kWarm, request.preset == "hifi" ? 1 : 0);
        const auto curve = device_curve(request.device);
        for (std::size_t i = 0; i < curve.size(); ++i) put(kDevice + i, curve[i]);
        // The first bounce off the west and the east wall, each from where that wall lies for this head.
        put(kWalls, headphones ? 0.075 * out_room : 0);
        put(kWallHz, hall ? 5200 : 3800);
        const double half = hall ? 6.1 : 12.0, x = std::max<double>(-half, std::min<double>(half, at_x));
        for (std::size_t wall = 0; wall < 2; ++wall) {
            const double away = wall == 0 ? x + half : half - x;
            const double angle = ((wall == 0 ? -right_x : right_x) + 1) * pi / 4;
            put(kBounce + wall, std::max<double>(0.014, std::min<double>(0.048, 2 * away / 343)) * rate);
            put(kBounce + 2 + wall * 2, std::cos(angle) + 0.18 * std::sin(angle));       // no wall is heard by one ear alone
            put(kBounce + 3 + wall * 2, std::sin(angle) + 0.18 * std::cos(angle));
        }
        put(kCross, hall ? 70 : 80);
        put(kSubBell, hall ? 58 : 55); put(kSubBoost, hall ? 1.6 : 1.5);
        // The same make-up rule as the browser's compressor: 60 % of what a full-scale signal loses.
        const double slope = 1 - 1 / tone.ratio, make_up = 0.6 * std::max<double>(0, -tone.threshold) * slope;
        put(kThreshold, tone.threshold); put(kSlope, slope); put(kKnee, tone.knee);
        put(kAttack, 1 - std::exp(-16 / (tone.attack * rate)));
        put(kRelease, 1 - std::exp(-16 / (tone.release * rate)));
        put(kPost, std::pow(10.0, (make_up + tone.post) / 20) * out_gain);
    }

    void process(const float* source, int channels, int frames, float* out) noexcept {
        const int second = channels > 1 ? 1 : 0;
        const std::ptrdiff_t stride = channels;
        float peak = state_.peak;
        for (std::ptrdiff_t n = 0; n < frames; ++n) {
            peak = std::max<float>(peak, std::max<float>(std::abs(source[n * stride]), std::abs(source[n * stride + second])));
        }
        state_.peak = std::isfinite(peak) ? peak : 0.0f;
        if (out == nullptr) return;
        for (int done = 0; done < frames;) {
            const int count = std::min<int>(kChunk, frames - done);
            render(source + done * stride, channels, second, count);
            float* to = out + static_cast<std::ptrdiff_t>(done) * 2;
            for (std::size_t n = 0; n < static_cast<std::size_t>(count); ++n) { to[n * 2] = out_l_[n]; to[n * 2 + 1] = out_r_[n]; }
            done += count;
        }
        state_.frames += frames;
    }

    /// True (and remembered) when a setting in [from, to] really moved since its filters were last computed.
    bool moved(std::size_t from, std::size_t to) noexcept {
        bool any = false;
        for (std::size_t i = from; i <= to; ++i) {
            if (std::abs(now_[i] - tuned_[i]) > 0.001f * std::max<float>(1.0f, std::abs(now_[i]))) any = true;
        }
        if (any) { for (std::size_t i = from; i <= to; ++i) tuned_[i] = now_[i]; }
        return any;
    }

    /// Follows the settings that shape filters; only what really moved is computed again.
    void retune() noexcept {
        using Kind = StageFilter::Kind;
        const float r = rate_;
        auto& f = filters_;
        // Linkwitz-Riley, 24 dB an octave: every path runs through two equal Butterworth filters.
        if (moved(kCross, kCross)) {
            const float cross = now_[kCross];
            for (std::size_t i = 0; i < 3; ++i) {                                 // left, right, centre
                f[i].tune(Kind::highpass, cross, r);
                f[34 + i].tune(Kind::highpass, cross, r);
            }
            f[11].tune(Kind::lowpass, cross, r);
            f[12].tune(Kind::lowpass, cross, r);
        }
        if (moved(kWallHz, kWallHz)) { for (std::size_t i = 0; i < 2; ++i) f[53 + i].tune(Kind::lowpass, now_[kWallHz], r); }
        if (moved(kSubBell, kSubBoost)) f[13].tune(Kind::peak, now_[kSubBell], r, 0.9f, now_[kSubBoost]);
        const std::size_t d = kDevice;
        if (moved(d + 1, d + 13)) {
            for (std::size_t i = 0; i < 2; ++i) {
                f[41 + i].tune(Kind::low_shelf, now_[d + 1], r, 0.7071f, now_[d + 2]);
                f[43 + i].tune(Kind::peak, now_[d + 3], r, now_[d + 4], now_[d + 5]);
                f[45 + i].tune(Kind::peak, now_[d + 6], r, now_[d + 7], now_[d + 8]);
                f[47 + i].tune(Kind::peak, now_[d + 9], r, now_[d + 10], now_[d + 11]);
                f[49 + i].tune(Kind::high_shelf, now_[d + 12], r, 0.7071f, now_[d + 13]);
            }
        }
        if (moved(kLow, kClean)) {
            for (std::size_t i = 0; i < 2; ++i) {
                f[24 + i].tune(Kind::highpass, now_[kClean], r);
                f[26 + i].tune(Kind::low_shelf, 90.0f, r, 0.7071f, now_[kLow]);
                f[28 + i].tune(Kind::peak, 260.0f, r, 1.0f, now_[kMud]);
                f[30 + i].tune(Kind::peak, 3100.0f, r, 1.0f, now_[kPresence]);
                f[32 + i].tune(Kind::high_shelf, now_[kAirHz], r, 0.7071f, now_[kAir]);
            }
        }
    }

    /// The highest point between samples b and c, at a quarter, a half and three quarters (Catmull-Rom): 4x true peak.
    static float between(float a, float b, float c, float d) noexcept {
        const float first = 0.8671875f * b + 0.2265625f * c - 0.0703125f * a - 0.0234375f * d;
        const float middle = 0.5625f * (b + c) - 0.0625f * (a + d);
        const float last = 0.2265625f * b + 0.8671875f * c - 0.0234375f * a - 0.0703125f * d;
        return std::max<float>(std::abs(first), std::max<float>(std::abs(middle), std::abs(last)));
    }

    [[nodiscard]] float* ring(int which) noexcept { return rings_.data() + static_cast<std::ptrdiff_t>(which) * kRing; }
    /// One-pole coefficient for a time constant in seconds.
    [[nodiscard]] float pole(float seconds) const noexcept { return 1.0f - std::exp(-1.0f / (seconds * rate_)); }

    /// The diffuse tail: a feedback delay network. Four lines, each darkened by velvet, are mixed by an orthogonal
    /// 4x4 Hadamard matrix (it keeps the energy, so only `feedback` decides the decay) and fed back. Lines 0 and 2
    /// start with the left channel, 1 and 3 with the right; the ears hear different pairs, so the tail surrounds the head.
    void diffuse(int start, int count, float from, float up) noexcept {
        if (from < 1e-5f && up <= 0) {
            if (state_.ringing) {                      // silent now: nothing old may sound at the next start
                std::fill(tail_.begin(), tail_.end(), 0.0f);
                tail_damp_.fill(0.0f);
                state_.ringing = false;
            }
            return;
        }
        state_.ringing = true;
        const float* room_l = ring(7);
        const float* room_r = ring(8);
        float* line0 = tail_.data();
        float* line1 = line0 + kRing;
        float* line2 = line1 + kRing;
        float* line3 = line2 + kRing;
        const int n0 = tail_length_[0], n1 = tail_length_[1], n2 = tail_length_[2], n3 = tail_length_[3];
        const float g0 = now_[kFeedback], g1 = now_[kFeedback + 1], g2 = now_[kFeedback + 2], g3 = now_[kFeedback + 3];
        const float velvet = 1.0f - std::exp(-2.0f * StageFilter::kPi * 5500.0f / rate_);
        const int before = static_cast<int>(0.022f * rate_);
        float d0 = tail_damp_[0], d1 = tail_damp_[1], d2 = tail_damp_[2], d3 = tail_damp_[3], level = from;
        for (int n = 0; n < count; ++n) {
            const int i = start + n;
            d0 += (line0[(i - n0) & kMask] - d0) * velvet;
            d1 += (line1[(i - n1) & kMask] - d1) * velvet;
            d2 += (line2[(i - n2) & kMask] - d2) * velvet;
            d3 += (line3[(i - n3) & kMask] - d3) * velvet;
            const float a = d0 * g0, b = d1 * g1, c = d2 * g2, d = d3 * g3;
            const float in_l = room_l[(i - before) & kMask] * 0.5f + 1e-18f;      // the constant keeps the lines out of denormals
            const float in_r = room_r[(i - before) & kMask] * 0.5f + 1e-18f;
            const int at = i & kMask;
            line0[at] = in_l + 0.5f * (a + b + c + d);
            line1[at] = in_r + 0.5f * (a - b + c - d);
            line2[at] = in_l + 0.5f * (a + b - c - d);
            line3[at] = in_r + 0.5f * (a - b - c + d);
            level += up;
            const float wet = level * kTailShare;
            acc_l_[static_cast<std::size_t>(n)] += (d0 - d2) * wet;
            acc_r_[static_cast<std::size_t>(n)] += (d1 - d3) * wet;
        }
        tail_damp_ = {d0, d1, d2, d3};
    }

    /// At most kChunk frames, into out_l_ and out_r_.
    void render(const float* source, int channels, int second, int count) noexcept {
        auto& f = filters_;
        const int start = state_.write;
        const std::size_t total = static_cast<std::size_t>(count);

        // Settings that move per chunk; the six mix gains also ramp inside it.
        const float step = 1.0f / static_cast<float>(count), glide = 1.0f - std::exp(-static_cast<float>(count) / (0.03f * rate_));
        const float head0 = now_[kHead], spk0 = now_[kSpeakerMix], theatre0 = now_[kTheatre], control0 = now_[kControl], post0 = now_[kPost];
        const float walls0 = now_[kWalls];
        for (std::size_t i = kHead; i < kBounce; ++i) now_[i] += (aim_[i] - now_[i]) * glide;
        retune();
        const float walls_up = (now_[kWalls] - walls0) * step;
        const float head_up = (now_[kHead] - head0) * step, spk_up = (now_[kSpeakerMix] - spk0) * step, post_up = (now_[kPost] - post0) * step;
        const float theatre_up = (now_[kTheatre] - theatre0) * step, control_up = (now_[kControl] - control0) * step;
        const float width = now_[kWidth], sub = now_[kSub];

        feed(source, channels, second, count, start, width, sub);

        // 2. Each speaker to both ears: time, level and head shadow, all gliding.
        const float k = pole(0.03f);
        for (std::size_t s = 0; s < kPlaces.size(); ++s) {
            const float* from = ring(kPlaces[s].ring);
            for (std::size_t ear = 0; ear < 2; ++ear) {
                const std::size_t g = s * 6 + ear, d = g + 2, h = g + 4;
                float& shadow = shadows_[s * 2 + ear];
                if (std::abs(aim_[g]) + std::abs(now_[g]) < 1e-5f) {
                    now_[g] = aim_[g]; now_[d] = aim_[d]; now_[h] = aim_[h]; shadow = 0;
                    continue;
                }
                auto& out = ear == 0 ? acc_l_ : acc_r_;
                float gain = now_[g], delay = now_[d], bright = now_[h], z = shadow;
                for (int n = 0; n < count; ++n) {
                    gain += (aim_[g] - gain) * k;
                    delay += (aim_[d] - delay) * k;
                    bright += (aim_[h] - bright) * k;
                    const int whole = static_cast<int>(delay), at = start + n - whole;
                    const float part = delay - static_cast<float>(whole);
                    const float a = from[at & kMask], b = from[(at - 1) & kMask];
                    z += (a + (b - a) * part - z) * bright;
                    out[static_cast<std::size_t>(n)] += z * gain;
                }
                now_[g] = gain; now_[d] = delay; now_[h] = bright; shadow = z;
            }
        }

        // 3. The room: eight early reflections an ear, every other one from across.
        for (std::size_t room = 0; room < 2; ++room) {
            const float from = room == 0 ? theatre0 : control0, up = room == 0 ? theatre_up : control_up;
            if (from < 1e-5f && up <= 0) continue;
            const float soft = 1.0f - std::exp(-2.0f * StageFilter::kPi * (room == 0 ? 6000.0f : 8200.0f) / rate_);
            for (std::size_t ear = 0; ear < 2; ++ear) {
                const std::size_t taps = room * 16 + ear * 8;
                auto& out = ear == 0 ? acc_l_ : acc_r_;
                float z = damp_[room * 2 + ear], level = from;
                for (int n = 0; n < count; ++n) {
                    float sum = 0;
                    for (std::size_t t = 0; t < 8; ++t) {
                        const float* side = ring((ear + t) % 2 == 0 ? 7 : 8);
                        sum += side[(start + n - tap_delay_[taps + t]) & kMask] * tap_gain_[taps + t];
                    }
                    z += (sum - z) * soft;
                    level += up;
                    out[static_cast<std::size_t>(n)] += z * level * kEarlyShare;
                }
                damp_[room * 2 + ear] = z;
            }
        }
        diffuse(start, count, theatre0 + control0, theatre_up + control_up);

        // The two side walls: their delays glide slowly (80 ms), so walking bends no pitch.
        if (walls0 < 1e-5f && walls_up <= 0) {
            for (std::size_t i = kBounce; i < kOuter; ++i) now_[i] = aim_[i];
        } else {
            const float slow = pole(0.08f);
            for (std::size_t wall = 0; wall < 2; ++wall) {
                const float* from = ring(wall == 0 ? 7 : 8);
                const std::size_t d = kBounce + wall, g = kBounce + 2 + wall * 2;
                float delay = now_[d], to_l = now_[g], to_r = now_[g + 1], level = walls0;
                for (int n = 0; n < count; ++n) {
                    delay += (aim_[d] - delay) * slow;
                    to_l += (aim_[g] - to_l) * slow;
                    to_r += (aim_[g + 1] - to_r) * slow;
                    level += walls_up;
                    const int whole = static_cast<int>(delay), at = start + n - whole;
                    const float part = delay - static_cast<float>(whole);
                    const float a = from[at & kMask], b = from[(at - 1) & kMask];
                    const float echo = f[53 + wall].run(a + (b - a) * part) * level;
                    acc_l_[static_cast<std::size_t>(n)] += echo * to_l;
                    acc_r_[static_cast<std::size_t>(n)] += echo * to_r;
                }
                now_[d] = delay; now_[g] = to_l; now_[g + 1] = to_r;
            }
        }

        finish(total, head0, head_up, spk0, spk_up, post0, post_up);
        state_.write = (start + count) & kMask;
    }

    /// 1. The feeds of every speaker, into their rings.
    void feed(const float* source, int channels, int second, int count, int start, float width, float sub) noexcept {
        auto& f = filters_;
        std::array<float*, kRings> to{};
        for (int i = 0; i < kRings; ++i) to[static_cast<std::size_t>(i)] = ring(i);
        for (int step = 0; step < count; ++step) {
            const int i = (start + step) & kMask;
            const std::size_t n = static_cast<std::size_t>(step);
            const float* frame = source + static_cast<std::ptrdiff_t>(step) * channels;
            float l = tame(frame[0]), r = tame(frame[second]);
            l += 1e-18f; r += 1e-18f;                                // keeps the filters out of denormals
            const float mid = (l + r) * 0.5f, side = (l - r) * 0.5f;
            const float main_l = f[34].run(f[0].run(l)), main_r = f[35].run(f[1].run(r));
            const float centre = f[36].run(f[2].run(f[3].run(mid)));
            const float around = f[5].run(f[4].run(side)), rear = f[6].run(around);
            const float top_l = f[9].run(f[7].run(l)) * 0.50f, top_r = f[10].run(f[8].run(r)) * 0.50f;
            const float low = f[13].run(f[12].run(f[11].run(mid)));
            to[0][i] = main_l; to[1][i] = main_r; to[2][i] = centre;
            to[3][i] = around; to[4][i] = rear;
            to[5][i] = top_l; to[6][i] = top_r;
            const float room_l = f[14].run(l), room_r = f[15].run(r);
            const float fill_l = f[37].run(room_l), fill_r = f[38].run(room_r);
            to[7][i] = room_l; to[8][i] = room_r;
            to[9][i] = fill_l; to[10][i] = fill_r;
            energy_[7] += fill_l * fill_l; energy_[8] += fill_r * fill_r;
            const float bass = low * sub;
            const float wide = side * width;
            flat_l_[n] = f[22].run(f[20].run(f[18].run(f[16].run(mid + wide))));
            flat_r_[n] = f[23].run(f[21].run(f[19].run(f[17].run(mid - wide))));
            acc_l_[n] = bass; acc_r_[n] = bass;
            energy_[0] += l * l; energy_[1] += r * r; energy_[2] += centre * centre; energy_[3] += low * low;
            energy_[4] += around * around; energy_[5] += rear * rear; energy_[6] += (top_l * top_l + top_r * top_r) * 0.5f;
        }
    }

    static float tame(float v) noexcept {
        return std::isfinite(v) ? std::max<float>(-kSane, std::min<float>(kSane, v)) : 0.0f;
    }

    /// 4. Tone, tube warmth, compressor, output device, look-ahead true-peak limiter (-1 dBTP).
    void finish(std::size_t count, float head, float head_up, float spk, float spk_up, float post, float post_up) noexcept {
        auto& f = filters_;
        State s = state_;
        const float threshold = aim_[kThreshold], slope = aim_[kSlope], knee = std::max<float>(0.01f, aim_[kKnee]);
        const float attack = aim_[kAttack], release = aim_[kRelease];
        const float listen = pole(0.010f), follow = pole(0.002f), recover = pole(0.120f), rise = 1.0f / (0.060f * rate_);
        const float top = kCeiling;
        const float warm = now_[kWarm], thin = now_[kDevice], outer = now_[kOuter];
        for (std::size_t n = 0; n < count; ++n) {
            head += head_up; spk += spk_up; post += post_up;
            float l = acc_l_[n] * head + flat_l_[n] * spk, r = acc_r_[n] * head + flat_r_[n] * spk;
            l = f[32].run(f[30].run(f[28].run(f[26].run(f[24].run(l)))));
            r = f[33].run(f[31].run(f[29].run(f[27].run(f[25].run(r)))));
            // The square adds the second harmonic and nothing else; the 20 Hz high-pass takes its offset away.
            const float tube_l = f[51].run(l + 0.018f * (l * l - 0.12f)), tube_r = f[52].run(r + 0.018f * (r * r - 0.12f));
            l += (tube_l - l) * warm; r += (tube_r - r) * warm;
            s.loud += (std::max<float>(l * l, r * r) - s.loud) * listen;
            if ((n & 15U) == 0U) {
                float wanted = 0;
                if (slope > 0) {
                    const float over = 10.0f * std::log10(s.loud + 1e-12f) - threshold;
                    if (over >= knee / 2.0f) {
                        wanted = over * slope;
                    } else if (over > -knee / 2.0f) {
                        const float into = over + knee / 2.0f;
                        wanted = slope * into * into / (2.0f * knee);
                    }
                }
                s.cut += (wanted - s.cut) * (wanted > s.cut ? attack : release);
                s.hold_gain = std::pow(10.0f, -s.cut / 20.0f);
            }
            s.squeeze += (s.hold_gain - s.squeeze) * follow;
            const float gain = s.squeeze * post;
            l *= gain; r *= gain;
            const float thin_l = f[39].run(l), thin_r = f[40].run(r);
            l += (thin_l - l) * thin; r += (thin_r - r) * thin;
            l = f[49].run(f[47].run(f[45].run(f[43].run(f[41].run(l)))));
            r = f[50].run(f[48].run(f[46].run(f[44].run(f[42].run(r)))));
            // Peaks between the samples count too.
            const float between_l = between(s.l3, s.l2, s.l1, l);
            const float between_r = between(s.r3, s.r2, s.r1, r);
            s.l3 = s.l2; s.l2 = s.l1; s.l1 = l;
            s.r3 = s.r2; s.r2 = s.r1; s.r1 = r;
            const float peak = std::max<float>(std::max<float>(std::abs(l), std::abs(r)), std::max<float>(between_l, between_r));
            const float safe = peak > top ? top / peak : 1.0f;
            if (safe <= s.limit) { s.limit = safe; s.hold = kLookAhead + 8; }
            else if (s.hold > 0) { s.hold -= 1; }
            else { s.limit += (1.0f - s.limit) * recover; }
            s.ceiling += (s.limit - s.ceiling) * 0.075f;
            const std::size_t slot = static_cast<std::size_t>(s.ahead);
            const float old_l = ahead_l_[slot], old_r = ahead_r_[slot];
            ahead_l_[slot] = l; ahead_r_[slot] = r;
            s.ahead = s.ahead + 1 == kLookAhead ? 0 : s.ahead + 1;
            s.fade = std::min<float>(1.0f, s.fade + rise);
            const float level = s.ceiling * s.fade;
            float far_l = std::max<float>(-top, std::min<float>(top, old_l * level));
            float far_r = std::max<float>(-top, std::min<float>(top, old_r * level));
            if (outer < 0.9999f) {                              // two gentle poles: the sound through a doorway
                s.far_l += (far_l - s.far_l) * outer; s.far_l2 += (s.far_l - s.far_l2) * outer;
                s.far_r += (far_r - s.far_r) * outer; s.far_r2 += (s.far_r - s.far_r2) * outer;
                far_l = s.far_l2; far_r = s.far_r2;
            } else {
                s.far_l = far_l; s.far_l2 = far_l; s.far_r = far_r; s.far_r2 = far_r;
            }
            out_l_[n] = far_l;
            out_r_[n] = far_r;
        }
        state_ = s;
    }

    const float rate_;
    const bool live_;

    // The mailbox: everything below `lock_` up to the audio side belongs to whoever holds it.
    std::atomic_flag lock_{};
    Shared shared_{};
    Block mail_{};
    std::array<float, kMeters> shared_energy_{};

    // The audio thread's own.
    State state_{};
    Block aim_{}, now_{}, tuned_{};
    std::array<StageFilter, kFilters> filters_{};
    std::vector<float> rings_ = std::vector<float>(static_cast<std::size_t>(kRing) * kRings, 0.0f);
    std::vector<float> tail_ = std::vector<float>(static_cast<std::size_t>(kRing) * 4, 0.0f);
    std::array<float, kSpeakers * 2> shadows_{};
    std::array<int, 32> tap_delay_{};
    std::array<float, 32> tap_gain_{};
    std::array<float, 4> damp_{}, tail_damp_{};
    std::array<int, 4> tail_length_{1, 1, 1, 1};
    std::array<float, kLookAhead> ahead_l_{}, ahead_r_{};
    std::array<float, kChunk> out_l_{}, out_r_{}, flat_l_{}, flat_r_{}, acc_l_{}, acc_r_{};
    std::array<float, kMeters> energy_{};
};

}  // namespace house

#if defined(__clang__)
#pragma STDC FP_CONTRACT DEFAULT
#endif
