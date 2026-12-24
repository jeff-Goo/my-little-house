// wasapi_stage.cpp - process loopback capture, the render loop and the mute that goes with it.
#include "wasapi_stage.hpp"

#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <audiopolicy.h>
#include <avrt.h>
#include <mmdeviceapi.h>
#include <mmreg.h>
#include <tlhelp32.h>

#include <wil/com.h>
#include <wil/resource.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstddef>
#include <cstdio>
#include <map>
#include <mutex>
#include <set>
#include <thread>
#include <utility>

#pragma comment(lib, "avrt.lib")
#pragma comment(lib, "mmdevapi.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "advapi32.lib")

namespace house {

namespace {

template <typename T> using Com = wil::com_ptr_nothrow<T>;

/// COM for the length of a thread.
class ComThread {
public:
    ComThread() : result_(CoInitializeEx(nullptr, COINIT_MULTITHREADED)) {}
    ~ComThread() { if (SUCCEEDED(result_)) CoUninitialize(); }
    ComThread(const ComThread&) = delete;
    ComThread& operator=(const ComThread&) = delete;
private:
    HRESULT result_;
};

/// The scheduler class for audio work, for the length of a thread.
class ProAudio {
public:
    ProAudio() : handle_(AvSetMmThreadCharacteristicsW(L"Pro Audio", &index_)) {}
    ~ProAudio() { if (handle_ != nullptr) AvRevertMmThreadCharacteristics(handle_); }
    ProAudio(const ProAudio&) = delete;
    ProAudio& operator=(const ProAudio&) = delete;
private:
    DWORD index_ = 0;
    HANDLE handle_;
};

std::string hex_code(HRESULT code) {
    char text[16];
    std::snprintf(text, sizeof text, "%08lX", static_cast<unsigned long>(code));
    return text;
}

// MARK: processes

struct Process { DWORD id = 0, parent = 0; std::wstring name; };

std::vector<Process> all_processes() {
    std::vector<Process> out;
    const wil::unique_hfile snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
    if (!snapshot) return out;
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof entry;
    for (BOOL more = Process32FirstW(snapshot.get(), &entry); more; more = Process32NextW(snapshot.get(), &entry)) {
        out.push_back({entry.th32ProcessID, entry.th32ParentProcessID, entry.szExeFile});
    }
    return out;
}

std::optional<ULONGLONG> started_at(DWORD pid) {
    const wil::unique_handle process(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
    FILETIME created{}, ended{}, kernel{}, user{};
    if (!process || !GetProcessTimes(process.get(), &created, &ended, &kernel, &user)) return std::nullopt;
    return static_cast<ULONGLONG>(created.dwHighDateTime) << 32U | created.dwLowDateTime;
}

/// A process and everything it started. Windows reuses process ids, so a "child" older than its parent is a stranger.
std::set<DWORD> process_tree(DWORD root) {
    std::set<DWORD> out;
    if (root == 0) return out;
    const std::vector<Process> all = all_processes();
    std::vector<DWORD> open{root};
    while (!open.empty()) {
        const DWORD parent = open.back();
        open.pop_back();
        if (!out.insert(parent).second) continue;
        std::optional<ULONGLONG> born;
        for (const Process& p : all) {
            if (p.parent != parent || p.id == parent || p.id == 0 || out.contains(p.id)) continue;
            if (!born) born = started_at(parent);
            const auto child = started_at(p.id);
            if (born && child && *child >= *born) open.push_back(p.id);
        }
    }
    return out;
}

// MARK: volume-mixer sessions

Com<IMMDeviceEnumerator> device_enumerator() {
    Com<IMMDeviceEnumerator> out;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&out)))) out.reset();
    return out;
}

/// Calls `visit(control, volume)` for each session of these processes, on every output device in use: a music app may
/// play somewhere else than the default device.
template <typename Visit>
void each_session(const std::set<DWORD>& pids, Visit&& visit) {
    if (pids.empty()) return;
    const auto enumerator = device_enumerator();
    Com<IMMDeviceCollection> devices;
    UINT device_count = 0;
    if (!enumerator || FAILED(enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &devices)) || FAILED(devices->GetCount(&device_count))) return;
    for (UINT d = 0; d < device_count; ++d) {
        Com<IMMDevice> device;
        Com<IAudioSessionManager2> manager;
        Com<IAudioSessionEnumerator> sessions;
        int count = 0;
        if (FAILED(devices->Item(d, &device))
            || FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(manager.put())))
            || FAILED(manager->GetSessionEnumerator(&sessions)) || FAILED(sessions->GetCount(&count))) continue;
        for (int i = 0; i < count; ++i) {
            Com<IAudioSessionControl> plain;
            if (FAILED(sessions->GetSession(i, &plain))) continue;
            const auto control = plain.try_query<IAudioSessionControl2>();
            const auto volume = plain.try_query<ISimpleAudioVolume>();
            DWORD pid = 0;
            // S_FALSE-like AUDCLNT_S_NO_SINGLE_PROCESS still names the process that opened the session.
            if (!control || !volume || FAILED(control->GetProcessId(&pid)) || !pids.contains(pid)) continue;
            visit(*control.get(), volume);
        }
    }
}

bool is_sounding(const std::set<DWORD>& pids) {
    bool any = false;
    each_session(pids, [&any](IAudioSessionControl2& control, const Com<ISimpleAudioVolume>&) {
        AudioSessionState state = AudioSessionStateInactive;
        if (SUCCEEDED(control.GetState(&state)) && state == AudioSessionStateActive) any = true;
    });
    return any;
}

/// The sessions this program has muted, and the way back.
class Mutes {
public:
    ~Mutes() { restore(); }

    /// Mutes what is not muted yet. A session the user had muted before we came is left alone; one that turns up muted
    /// later has inherited our mute and is ours to undo. Returns how many sessions are muted by us.
    std::size_t mute(const std::set<DWORD>& pids, const std::string& source) {
        const bool first = held_.empty();
        each_session(pids, [&](IAudioSessionControl2& control, const Com<ISimpleAudioVolume>& volume) {
            wil::unique_cotaskmem_string id;
            if (FAILED(control.GetSessionInstanceIdentifier(&id)) || !id || held_.contains(id.get())) return;
            BOOL already = FALSE;
            if (FAILED(volume->GetMute(&already)) || (already && first)) return;
            write_setting(marker(source).c_str(), 1);           // before the mute, so that no crash can slip between
            if (already || SUCCEEDED(volume->SetMute(TRUE, nullptr))) held_.emplace(id.get(), volume);
        });
        if (!held_.empty()) source_ = source;
        else if (first) delete_setting(marker(source).c_str());
        return held_.size();
    }

    void restore() {
        if (held_.empty()) return;
        bool all = true;
        for (const auto& [id, volume] : held_) all = SUCCEEDED(volume->SetMute(FALSE, nullptr)) && all;
        held_.clear();
        // A session that is already gone took its mute along into Windows' memory: the note stays until it is back.
        if (all) delete_setting(marker(source_).c_str());
    }

    /// Undoes what an earlier run (or a session that ended while muted) left behind.
    void repair(const std::string& source, DWORD pid) {
        if (pid == 0 || !held_.empty() || !read_setting(marker(source).c_str())) return;
        bool found = false;
        each_session(process_tree(pid), [&found](IAudioSessionControl2&, const Com<ISimpleAudioVolume>& volume) {
            if (SUCCEEDED(volume->SetMute(FALSE, nullptr))) found = true;
        });
        if (found) delete_setting(marker(source).c_str());
    }

private:
    static std::wstring marker(const std::string& source) { return L"Muted-" + widen(source); }
    std::map<std::wstring, Com<ISimpleAudioVolume>> held_;
    std::string source_;
};

// MARK: process loopback

/// Receives the result of ActivateAudioInterfaceAsync on whatever thread it comes. It owns the parameters, so that a
/// call that is given up on never reads freed memory.
class Activation final : public IActivateAudioInterfaceCompletionHandler, public IAgileObject {
public:
    explicit Activation(DWORD pid) {
        params_.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
        params_.ProcessLoopbackParams.TargetProcessId = pid;
        params_.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
        blob_.vt = VT_BLOB;
        blob_.blob.cbSize = sizeof params_;
        blob_.blob.pBlobData = reinterpret_cast<BYTE*>(&params_);
    }

    HRESULT activate(Com<IAudioClient>& out) {
        if (!done_) return E_OUTOFMEMORY;
        Com<IActivateAudioInterfaceAsyncOperation> operation;
        const HRESULT asked = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient), &blob_, this, &operation);
        if (FAILED(asked)) return asked;
        if (WaitForSingleObject(done_.get(), 3000) != WAIT_OBJECT_0) return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
        Com<IUnknown> found;
        HRESULT result = E_FAIL;
        const HRESULT read = operation->GetActivateResult(&result, &found);
        if (FAILED(read)) return read;
        if (FAILED(result)) return result;
        return found ? found.query_to(&out) : E_NOINTERFACE;
    }

    STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation*) override {
        SetEvent(done_.get());
        return S_OK;
    }
    STDMETHODIMP QueryInterface(REFIID id, void** out) override {
        if (out == nullptr) return E_POINTER;
        if (id == __uuidof(IUnknown) || id == __uuidof(IActivateAudioInterfaceCompletionHandler)) {
            *out = static_cast<IActivateAudioInterfaceCompletionHandler*>(this);
        } else if (id == __uuidof(IAgileObject)) {
            *out = static_cast<IAgileObject*>(this);
        } else {
            *out = nullptr;
            return E_NOINTERFACE;
        }
        AddRef();
        return S_OK;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return ++references_; }
    STDMETHODIMP_(ULONG) Release() override {
        const ULONG left = --references_;
        if (left == 0) delete this;
        return left;
    }

private:
    ~Activation() = default;
    std::atomic<ULONG> references_{1};
    AUDIOCLIENT_ACTIVATION_PARAMS params_{};
    PROPVARIANT blob_{};
    wil::unique_handle done_{CreateEventW(nullptr, TRUE, FALSE, nullptr)};
};

WAVEFORMATEX float_stereo(DWORD rate) {
    WAVEFORMATEX format{};
    format.wFormatTag = WAVE_FORMAT_IEEE_FLOAT;
    format.nChannels = 2;
    format.nSamplesPerSec = rate;
    format.wBitsPerSample = 32;
    format.nBlockAlign = 8;
    format.nAvgBytesPerSec = rate * 8;
    return format;
}

/// What a process tree plays, as float stereo.
class LoopbackCapture {
public:
    LoopbackCapture() = default;
    ~LoopbackCapture() { if (client_) client_->Stop(); }
    LoopbackCapture(const LoopbackCapture&) = delete;
    LoopbackCapture& operator=(const LoopbackCapture&) = delete;

    HRESULT open(DWORD pid, DWORD rate) {
        if (!ready_) return E_OUTOFMEMORY;
        Com<Activation> activation;
        activation.attach(new Activation(pid));
        HRESULT hr = activation->activate(client_);
        if (FAILED(hr)) return hr;
        // The loopback device has no mix format of its own: it converts to whatever is asked for.
        const WAVEFORMATEX format = float_stereo(rate);
        hr = client_->Initialize(AUDCLNT_SHAREMODE_SHARED,
                                 AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                                     | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                                 2000000, 0, &format, nullptr);
        if (SUCCEEDED(hr)) hr = client_->SetEventHandle(ready_.get());
        if (SUCCEEDED(hr)) hr = client_->GetService(IID_PPV_ARGS(&service_));
        if (SUCCEEDED(hr)) hr = client_->Start();
        return hr;
    }

    [[nodiscard]] HANDLE ready() const { return ready_.get(); }

    /// Hands over every waiting packet as `take(const float* samples_or_null, frames)`; null is silence.
    template <typename Take>
    HRESULT drain(Take&& take) {
        for (;;) {
            UINT32 waiting = 0;
            HRESULT hr = service_->GetNextPacketSize(&waiting);
            if (FAILED(hr)) return hr;
            if (waiting == 0) return S_OK;
            BYTE* data = nullptr;
            UINT32 frames = 0;
            DWORD flags = 0;
            hr = service_->GetBuffer(&data, &frames, &flags, nullptr, nullptr);
            if (FAILED(hr)) return hr;
            if (hr == AUDCLNT_S_BUFFER_EMPTY) return S_OK;
            take((flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0U ? nullptr : reinterpret_cast<const float*>(data), frames);
            hr = service_->ReleaseBuffer(frames);
            if (FAILED(hr)) return hr;
        }
    }

private:
    wil::unique_handle ready_{CreateEventW(nullptr, FALSE, FALSE, nullptr)};
    Com<IAudioClient> client_;
    Com<IAudioCaptureClient> service_;
};

// MARK: between two clocks

/// Stereo frames between the capture's clock and the output device's. It keeps 10 to 50 ms in hand. While the two agree the
/// samples pass through untouched; when they drift apart, reading runs 0.3 % faster or slower (5 cents) until the
/// middle is reached again. Not thread-safe: one thread writes and reads.
class ElasticBuffer {
public:
    explicit ElasticBuffer(double rate)
        : target_(static_cast<std::size_t>(rate * 0.020)), frames_(static_cast<std::size_t>(rate * 0.5)), data_(frames_ * 2) {}

    void write(const float* samples, std::size_t count) {
        for (std::size_t i = 0; i < count; ++i) {
            const std::size_t at = (write_ % frames_) * 2;
            data_[at] = samples != nullptr ? samples[i * 2] : 0.0f;
            data_[at + 1] = samples != nullptr ? samples[i * 2 + 1] : 0.0f;
            ++write_;
        }
        // Far too much (the output stood still): keep the newest.
        if (write_ - read_ > frames_ - 4) { read_ = write_ - target_; part_ = 0; step_ = 1; }
    }

    void read(float* out, std::size_t count) {
        // What will be left after this read decides: sound arrives in packets as large as the reads themselves.
        const std::size_t held = write_ - read_, spare = held > count ? held - count : 0;
        if (!running_ && spare >= target_) running_ = true;
        if (step_ == 1.0 && spare > target_ * 5 / 2) step_ = 1 + kBend;
        else if (step_ == 1.0 && spare < target_ * 3 / 4) step_ = 1 - kBend;
        const bool settled = (step_ > 1 && spare <= target_) || (step_ < 1 && spare >= target_);
        for (std::size_t i = 0; i < count; ++i) {
            // Two frames ahead are needed for the curve.
            if (!running_ || write_ - read_ < 3) {
                running_ = false;
                out[i * 2] = out[i * 2 + 1] = 0;
                continue;
            }
            for (std::size_t side = 0; side < 2; ++side) {
                out[i * 2 + side] = part_ == 0 ? sample(read_, side) : curve(side, static_cast<float>(part_));
            }
            part_ += step_;
            // Return to whole samples exactly when the position passes one, so nothing jumps.
            const double whole = std::floor(part_);
            part_ -= whole;
            read_ += static_cast<std::size_t>(whole);
            if (settled && step_ != 1.0 && part_ < kBend) {
                part_ = 0;
                step_ = 1;
            }
        }
    }

    [[nodiscard]] std::size_t held() const { return write_ - read_; }

private:
    static constexpr double kBend = 0.003;
    [[nodiscard]] float sample(std::size_t frame, std::size_t side) const { return data_[(frame % frames_) * 2 + side]; }
    /// Catmull-Rom between read_ and read_ + 1.
    [[nodiscard]] float curve(std::size_t side, float t) const {
        const float a = sample(read_ > 0 ? read_ - 1 : 0, side), b = sample(read_, side), c = sample(read_ + 1, side), d = sample(read_ + 2, side);
        return b + 0.5f * t * (c - a + t * (2.0f * a - 5.0f * b + 4.0f * c - d + t * (3.0f * (b - c) + d - a)));
    }

    std::size_t target_, frames_;
    std::vector<float> data_;
    std::size_t write_ = 0, read_ = 0;       // frames since the start
    double part_ = 0, step_ = 1;
    bool running_ = false;
};

// MARK: one capture and its engine

/// A probe (listens, plays nothing) or the live stage, on a thread of its own.
class Link {
public:
    Link(DWORD pid, bool live, const WallStageRequest& request) : pid_(pid), live_(live), request_(request) {
        thread_ = std::thread([this] { run(); });
    }
    ~Link() {
        SetEvent(stop_.get());
        if (thread_.joinable()) thread_.join();
    }
    Link(const Link&) = delete;
    Link& operator=(const Link&) = delete;

    [[nodiscard]] DWORD pid() const { return pid_; }
    [[nodiscard]] bool live() const { return live_; }
    /// S_OK while all is well.
    [[nodiscard]] HRESULT failure() const { return failure_; }
    /// The engine, once capture (and output) run.
    [[nodiscard]] WallStageDSP* dsp() const { return started_ ? dsp_.get() : nullptr; }
    void set(const WallStageRequest& request) {
        const std::lock_guard guard(mutex_);
        request_ = request;
        if (dsp_) dsp_->set(request);
    }

private:
    void run() {
        const ComThread com;
        const HRESULT result = live_ ? play() : listen();
        if (FAILED(result)) failure_ = result;
    }

    void build(double rate) {
        const std::lock_guard guard(mutex_);
        dsp_ = std::make_unique<WallStageDSP>(rate, live_, request_);
    }

    HRESULT listen() {
        LoopbackCapture capture;
        build(48000);
        HRESULT hr = capture.open(pid_, 48000);
        if (FAILED(hr)) return hr;
        started_ = true;
        const HANDLE waits[] = {stop_.get(), capture.ready()};
        while (WaitForMultipleObjects(2, waits, FALSE, 200) != WAIT_OBJECT_0) {
            hr = capture.drain([this](const float* samples, UINT32 frames) {
                dsp_->process_interleaved(samples, 2, nullptr, static_cast<int>(frames));
            });
            if (FAILED(hr)) return hr;
        }
        return S_OK;
    }

    HRESULT play() {
        const auto enumerator = device_enumerator();
        if (!enumerator) return E_NOINTERFACE;
        Com<IMMDevice> device;
        HRESULT hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device);
        if (FAILED(hr)) return hr;
        Com<IAudioClient> client;
        hr = device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(client.put()));
        if (FAILED(hr)) return hr;
        wil::unique_cotaskmem_ptr<WAVEFORMATEX> mix;
        hr = client->GetMixFormat(wil::out_param(mix));
        if (FAILED(hr)) return hr;
        const DWORD rate = std::clamp<DWORD>(mix->nSamplesPerSec, 8000, 192000);
        // Stereo at the device's own rate; Windows spreads it over whatever speakers there are.
        const WAVEFORMATEX format = float_stereo(rate);
        hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED,
                                AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                                300000, 0, &format, nullptr);
        if (FAILED(hr)) return hr;
        const wil::unique_handle hungry(CreateEventW(nullptr, FALSE, FALSE, nullptr));
        if (!hungry) return E_OUTOFMEMORY;
        UINT32 capacity = 0;
        Com<IAudioRenderClient> output;
        if (FAILED(hr = client->SetEventHandle(hungry.get())) || FAILED(hr = client->GetBufferSize(&capacity))
            || FAILED(hr = client->GetService(IID_PPV_ARGS(&output)))) return hr;

        build(rate);
        ElasticBuffer buffer(rate);
        std::vector<float> samples(static_cast<std::size_t>(capacity) * 2);
        LoopbackCapture capture;
        if (FAILED(hr = capture.open(pid_, rate))) return hr;
        const ProAudio priority;

        const auto feed = [&]() -> HRESULT {
            UINT32 padding = 0;
            HRESULT result = client->GetCurrentPadding(&padding);
            if (FAILED(result)) return result;
            const UINT32 frames = capacity - std::min<UINT32>(padding, capacity);
            if (frames == 0) return S_OK;
            BYTE* to = nullptr;
            if (FAILED(result = output->GetBuffer(frames, &to))) return result;
            buffer.read(samples.data(), frames);
            dsp_->process_interleaved(samples.data(), 2, reinterpret_cast<float*>(to), static_cast<int>(frames));
            return output->ReleaseBuffer(frames, 0);
        };
        if (FAILED(hr = feed()) || FAILED(hr = client->Start())) return hr;
        started_ = true;
        const HANDLE waits[] = {stop_.get(), hungry.get(), capture.ready()};
        for (;;) {
            const DWORD woke = WaitForMultipleObjects(3, waits, FALSE, 1000);
            if (woke == WAIT_OBJECT_0) break;
            if (woke == WAIT_FAILED) { hr = HRESULT_FROM_WIN32(GetLastError()); break; }
            hr = capture.drain([&buffer](const float* data, UINT32 frames) { buffer.write(data, frames); });
            if (FAILED(hr)) break;
            // A device that stops asking for a whole second is asked itself: it answers when it has gone.
            if (woke != WAIT_OBJECT_0 + 2 && FAILED(hr = feed())) break;
        }
        client->Stop();
        return hr;
    }

    const DWORD pid_;
    const bool live_;
    std::mutex mutex_;                      // guards request_ and the making of dsp_; the audio loop never takes it
    WallStageRequest request_;
    std::unique_ptr<WallStageDSP> dsp_;
    std::atomic<bool> started_{false};
    std::atomic<HRESULT> failure_{S_OK};
    wil::unique_handle stop_{CreateEventW(nullptr, TRUE, FALSE, nullptr)};
    std::thread thread_;
};

/// Tells when headphones are plugged in or another output is chosen.
class DeviceWatcher final : public IMMNotificationClient {
public:
    explicit DeviceWatcher(std::shared_ptr<std::atomic<bool>> changed) : changed_(std::move(changed)) {}
    STDMETHODIMP OnDefaultDeviceChanged(EDataFlow flow, ERole role, LPCWSTR) override {
        if (flow == eRender && role == eConsole) *changed_ = true;
        return S_OK;
    }
    STDMETHODIMP OnDeviceStateChanged(LPCWSTR, DWORD) override { return S_OK; }
    STDMETHODIMP OnDeviceAdded(LPCWSTR) override { return S_OK; }
    STDMETHODIMP OnDeviceRemoved(LPCWSTR) override { return S_OK; }
    STDMETHODIMP OnPropertyValueChanged(LPCWSTR, const PROPERTYKEY) override { return S_OK; }
    STDMETHODIMP QueryInterface(REFIID id, void** out) override {
        if (out == nullptr) return E_POINTER;
        if (id != __uuidof(IUnknown) && id != __uuidof(IMMNotificationClient)) { *out = nullptr; return E_NOINTERFACE; }
        *out = static_cast<IMMNotificationClient*>(this);
        AddRef();
        return S_OK;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return ++references_; }
    STDMETHODIMP_(ULONG) Release() override {
        const ULONG left = --references_;
        if (left == 0) delete this;
        return left;
    }
private:
    ~DeviceWatcher() = default;
    std::atomic<ULONG> references_{1};
    std::shared_ptr<std::atomic<bool>> changed_;
};

}  // namespace

// MARK: public helpers

bool is_process_loopback_supported() {
    static const bool supported = [] {
        using GetVersion = LONG(WINAPI*)(OSVERSIONINFOW*);
        const HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
        const auto address = ntdll != nullptr ? GetProcAddress(ntdll, "RtlGetVersion") : nullptr;
        const auto get_version = reinterpret_cast<GetVersion>(reinterpret_cast<void*>(address));
        OSVERSIONINFOW version{};
        version.dwOSVersionInfoSize = sizeof version;
        return get_version != nullptr && get_version(&version) == 0
            && (version.dwMajorVersion > 10 || (version.dwMajorVersion == 10 && version.dwBuildNumber >= 20348));
    }();
    return supported;
}

DWORD find_music_app(std::string_view source) {
    std::vector<const wchar_t*> names;
    if (source == "music") names = {L"AppleMusic.exe", L"iTunes.exe"};
    else if (source == "netease") names = {L"cloudmusic.exe"};
    if (names.empty()) return 0;
    const std::vector<Process> all = all_processes();
    for (const wchar_t* name : names) {
        // NetEase runs several processes of one name: the one not started by another of them is the root.
        std::set<DWORD> same;
        for (const Process& p : all) { if (_wcsicmp(p.name.c_str(), name) == 0) same.insert(p.id); }
        for (const Process& p : all) { if (same.contains(p.id) && !same.contains(p.parent)) return p.id; }
        if (!same.empty()) return *same.begin();
    }
    return 0;
}

std::optional<int> app_volume(DWORD pid) {
    std::optional<int> out;
    each_session(process_tree(pid), [&out](IAudioSessionControl2&, const Com<ISimpleAudioVolume>& volume) {
        float level = 0;
        if (SUCCEEDED(volume->GetMasterVolume(&level))) out = std::max<int>(out.value_or(0), static_cast<int>(std::lround(level * 100.0f)));
    });
    return out;
}

bool set_app_volume(DWORD pid, int percent) {
    bool any = false;
    const float level = static_cast<float>(std::clamp<int>(percent, 0, 100)) / 100.0f;
    each_session(process_tree(pid), [&any, level](IAudioSessionControl2&, const Com<ISimpleAudioVolume>& volume) {
        if (SUCCEEDED(volume->SetMasterVolume(level, nullptr))) any = true;
    });
    return any;
}

// MARK: the stage

struct WasapiWallAudioStage::Impl {
    enum class Phase {
        probing,        // listening, nothing muted
        starting,       // the stage opens; the source still plays by itself
        verifying,      // muted: does the capture go on?
        doubting,       // it did not. Unmuted again: does the sound come back, or was it only a pause?
        live,
    };
    static constexpr float kHeard = 1e-4f;
    static constexpr double kSettle = 0.12, kVerify = 0.25, kDoubt = 1.0;

    OnState on_state;
    OnLevels on_levels;

    std::mutex mutex;
    std::condition_variable wake;
    std::optional<WallStageRequest> wanted;                 // from the UI thread
    DWORD browser_pid = 0;
    DWORD house_browser_pid = 0;
    bool changed = false, quitting = false;
    std::shared_ptr<std::atomic<bool>> device_changed = std::make_shared<std::atomic<bool>>(false);

    // The control thread's own.
    std::optional<WallStageRequest> request;
    DWORD web_pid = 0;
    DWORD house_pid = 0;
    std::unique_ptr<Link> link;
    std::optional<Mutes> mutes;
    Phase phase = Phase::probing;
    float loudest = 0;
    bool proven = false;                                    // muting and capturing work together on this device
    int strikes = 0;                                        // how often the capture fell silent with the mute
    int tries = 0, failures = 0, idle = 0;
    std::int64_t inputs = 0;
    double next_scan = 0, next_check = 0, next_repair = 0, since = 0, heard_at = 0, fed_at = 0;
    std::string last_state;

    std::thread thread;                                     // last: it uses everything above

    Impl(OnState state, OnLevels levels) : on_state(std::move(state)), on_levels(std::move(levels)), thread([this] { run(); }) {}

    void say(const std::string& state, const std::string& detail = {}) {
        if (state == last_state) return;
        last_state = state;
        on_state(state, detail);
    }

    void run() {
        const ComThread com;
        mutes.emplace();
        const auto enumerator = device_enumerator();
        Com<DeviceWatcher> watcher;
        watcher.attach(new DeviceWatcher(device_changed));
        const bool watching = enumerator && SUCCEEDED(enumerator->RegisterEndpointNotificationCallback(watcher.get()));
        for (;;) {
            {
                std::unique_lock guard(mutex);
                wake.wait_for(guard, std::chrono::milliseconds(pause()), [this] { return changed || quitting; });
                if (quitting) break;
                if (std::exchange(changed, false)) {
                    const auto next = wanted;
                    web_pid = browser_pid;
                    house_pid = house_browser_pid;
                    guard.unlock();
                    follow(next);
                }
            }
            tick(uptime());
        }
        close();
        if (request) say("off");
        mutes.reset();
        if (watching) enumerator->UnregisterEndpointNotificationCallback(watcher.get());
    }

    /// Milliseconds to the next look.
    [[nodiscard]] int pause() const {
        if (!request) return 1000;
        if (link && (phase == Phase::starting || phase == Phase::verifying || phase == Phase::doubting)) return 15;
        return request->meters && phase == Phase::live ? 66 : 250;
    }

    void follow(const std::optional<WallStageRequest>& next) {
        const auto old = request;
        request = next;
        if (!next) {
            if (!old) return;
            close();
            say("off");
            return;
        }
        if (!old) { last_state.clear(); say("waiting"); }
        if (!old || (next->playing && !old->playing)) retry(0);
        if (link && !(old && *old == *next)) link->set(*next);
        if (old && old->source != next->source) {           // never go on capturing the app that was left
            strikes = 0;
            retry(0);
            last_state.clear();
            say("waiting");
            reopen();
        }
    }

    void retry(double seconds) {
        tries = 0;
        failures = 0;
        next_scan = uptime() + seconds;
    }

    [[nodiscard]] DWORD target() const { return !request ? 0 : request->source == "web" ? web_pid : find_music_app(request->source); }

    void open(bool live, Phase next) {
        link = std::make_unique<Link>(target(), live, *request);
        phase = next;
        loudest = 0;
        inputs = 0;
        idle = 0;
        since = heard_at = fed_at = uptime();
        next_check = since + 1;
    }

    /// Both WebView2 environments run as msedgewebview2.exe; keep the house's own sound unmuted.
    void unmute_house() const {
        if (house_pid == 0) return;
        each_session(process_tree(house_pid), [](IAudioSessionControl2&, const Com<ISimpleAudioVolume>& volume) {
            BOOL muted = FALSE;
            if (SUCCEEDED(volume->GetMute(&muted)) && muted) volume->SetMute(FALSE, nullptr);
        });
    }

    /// The source gets its own sound back before the stage's ends.
    void close() {
        if (mutes) mutes->restore();
        unmute_house();
        link.reset();
        phase = Phase::probing;
    }

    void reopen() {
        close();
        tries = 0;
        next_scan = uptime();
        if (last_state == "live") say("waiting");
    }

    void fail(const std::string& detail) {
        close();
        ++failures;
        next_scan = uptime() + failures * 2;
        say("unavailable", detail);
    }

    void tick(double now) {
        if (now >= next_repair && !(link && link->live())) {
            next_repair = now + 1;
            mutes->repair("web", web_pid);
            for (const char* app : {"music", "netease"}) {
                if (read_setting((L"Muted-" + widen(app)).c_str())) mutes->repair(app, find_music_app(app));
            }
        }
        if (device_changed->exchange(false)) {
            proven = false;
            strikes = 0;
            if (request) { close(); retry(0.3); }
        }
        if (!request) return;
        if (link) { watch(now); return; }
        if (now < next_scan || failures >= 5 || strikes >= 2) return;
        // Once a second for 15 tries; then only a slow look, for players that never report "play".
        ++tries;
        next_scan = now + (tries < 15 ? 1 : 5);
        if (!is_process_loopback_supported()) { failures = 5; say("unavailable", "windows-version"); return; }
        const DWORD pid = target();
        if (pid != 0 && is_sounding(process_tree(pid))) open(proven, proven ? Phase::starting : Phase::probing);
    }

    void watch(double now) {
        if (const HRESULT failure = link->failure(); FAILED(failure)) {
            // The device went away: that is no fault, the new one is opened next.
            if (failure == AUDCLNT_E_DEVICE_INVALIDATED && failures < 5) { ++failures; close(); next_scan = now + 0.3; return; }
            fail("audio-" + hex_code(failure));
            return;
        }
        WallStageDSP* const dsp = link->dsp();
        if (dsp == nullptr) { if (now - since > 6) fail("no-start"); return; }
        const WallStageDSP::Reading seen = dsp->read();
        if (seen.inputs != inputs) { inputs = seen.inputs; fed_at = now; }
        if (link->live() && now - fed_at > 3) { fail("no-callbacks"); return; }
        const bool heard = seen.peak > kHeard;
        if (heard) heard_at = now;

        switch (phase) {
        case Phase::probing:
            if (heard) { close(); open(true, Phase::starting); return; }
            break;
        case Phase::starting:
            if (seen.inputs == 0) return;
            if (mutes->mute(process_tree(link->pid()), request->source) == 0) { fail("no-session"); return; }
            unmute_house();
            phase = Phase::verifying;
            since = now;
            loudest = 0;
            if (proven) go_live(now);
            return;
        case Phase::verifying:
            // What was captured before the mute has to run through first.
            if (now - since < kSettle) return;
            loudest = std::max<float>(loudest, now - since < kSettle + 0.03 ? 0.0f : seen.peak);
            if (loudest > kHeard) { proven = true; strikes = 0; if (now - since >= kSettle + kVerify) go_live(now); return; }
            if (now - since < kSettle + kVerify) return;
            close();                                        // unmuted, this instant
            open(false, Phase::doubting);
            return;
        case Phase::doubting:
            if (heard) {
                ++strikes;
                close();
                failures = 5;                               // until playback starts anew; the second time for good
                say("unavailable", "mute-blocks-loopback");
            } else if (now - since > kDoubt) {
                reopen();                                   // the page itself had fallen silent
            }
            return;
        case Phase::live:
            if (request->meters) on_levels(WallStageDSP::page_levels(seen, *request));
            // A playing page that gives nothing for ten seconds: stop muting it and listen again.
            if (!request->playing) heard_at = now;
            else if (now - heard_at > 10) { proven = false; say("waiting"); reopen(); return; }
            break;
        }

        if (now < next_check) return;
        next_check = now + 1;
        const DWORD pid = target();
        if (pid != link->pid()) { reopen(); return; }
        const std::set<DWORD> tree = process_tree(pid);
        if (phase == Phase::live) {
            mutes->mute(tree, request->source);             // a new tab or song may open a new session
            unmute_house();
        }
        idle = is_sounding(tree) ? 0 : idle + 1;
        if (idle > 45) reopen();                            // long paused: let the output device sleep
    }

    void go_live(double now) {
        phase = Phase::live;
        heard_at = now;
        failures = 0;
        say("live");
    }
};

WasapiWallAudioStage::WasapiWallAudioStage(OnState on_state, OnLevels on_levels)
    : impl_(std::make_unique<Impl>(std::move(on_state), std::move(on_levels))) {}
WasapiWallAudioStage::~WasapiWallAudioStage() { shutdown(); }

void WasapiWallAudioStage::set_browser_pid(DWORD pid) {
    if (!impl_) return;
    { const std::lock_guard guard(impl_->mutex); impl_->browser_pid = pid; impl_->changed = true; }
    impl_->wake.notify_one();
}
void WasapiWallAudioStage::set_house_pid(DWORD pid) {
    if (!impl_) return;
    { const std::lock_guard guard(impl_->mutex); impl_->house_browser_pid = pid; impl_->changed = true; }
    impl_->wake.notify_one();
}
void WasapiWallAudioStage::run(const WallStageRequest& request) {
    if (!impl_) return;
    { const std::lock_guard guard(impl_->mutex); impl_->wanted = request; impl_->changed = true; }
    impl_->wake.notify_one();
}
void WasapiWallAudioStage::stop() {
    if (!impl_) return;
    { const std::lock_guard guard(impl_->mutex); impl_->wanted.reset(); impl_->changed = true; }
    impl_->wake.notify_one();
}
void WasapiWallAudioStage::shutdown() {
    if (!impl_) return;
    { const std::lock_guard guard(impl_->mutex); impl_->quitting = true; }
    impl_->wake.notify_one();
    if (impl_->thread.joinable()) impl_->thread.join();
    impl_.reset();
}

// MARK: the Shared TV

struct WasapiTvAudioCapturer::Impl {
    static constexpr std::size_t kChunk = 1024;             // frames, about 21 ms

    DWORD pid;
    OnAudio on_audio;
    OnReady on_ready;
    wil::unique_handle stop{CreateEventW(nullptr, TRUE, FALSE, nullptr)};
    std::vector<std::uint8_t> pcm;
    bool loud = false;
    int silence_tail = 0;
    std::thread thread;                                     // last: it uses everything above

    Impl(DWORD process, OnAudio audio, OnReady ready)
        : pid(process), on_audio(std::move(audio)), on_ready(std::move(ready)), thread([this] { run(); }) {}
    ~Impl() {
        SetEvent(stop.get());
        thread.join();
    }

    void run() {
        const ComThread com;
        LoopbackCapture capture;
        if (FAILED(capture.open(pid, kRate))) { on_ready(false); return; }
        on_ready(true);
        const ProAudio priority;
        const HANDLE waits[] = {stop.get(), capture.ready()};
        while (WaitForMultipleObjects(2, waits, FALSE, 200) != WAIT_OBJECT_0) {
            if (FAILED(capture.drain([this](const float* samples, UINT32 frames) { take(samples, frames); }))) { on_ready(false); return; }
        }
    }

    void take(const float* samples, UINT32 frames) {
        for (std::size_t i = 0; i < static_cast<std::size_t>(frames) * 2; ++i) {
            const float raw = samples != nullptr ? samples[i] : 0.0f, v = std::isfinite(raw) ? raw : 0.0f;
            if (std::abs(v) > 1e-4f) loud = true;
            const int whole = static_cast<int>(std::clamp<float>(v, -1.0f, 1.0f) * 32767.0f);
            pcm.push_back(static_cast<std::uint8_t>(static_cast<unsigned>(whole) & 0xFFU));
            pcm.push_back(static_cast<std::uint8_t>((static_cast<unsigned>(whole) >> 8U) & 0xFFU));
            if (pcm.size() < kChunk * 4) continue;
            if (loud) silence_tail = 3;
            if (loud || silence_tail-- > 0) on_audio(pcm, kRate);
            silence_tail = std::max<int>(silence_tail, 0);
            loud = false;
            pcm.clear();
        }
    }
};

WasapiTvAudioCapturer::WasapiTvAudioCapturer() = default;
WasapiTvAudioCapturer::~WasapiTvAudioCapturer() = default;
void WasapiTvAudioCapturer::start(DWORD pid, OnAudio on_audio, OnReady on_ready) {
    impl_.reset();
    if (pid == 0 || !is_process_loopback_supported()) { on_ready(false); return; }
    impl_ = std::make_unique<Impl>(pid, std::move(on_audio), std::move(on_ready));
}
void WasapiTvAudioCapturer::stop() { impl_.reset(); }

}  // namespace house
