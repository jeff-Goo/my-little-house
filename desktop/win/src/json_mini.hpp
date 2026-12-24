// json_mini.hpp - a small strict JSON value, parser and serializer. Portable C++20, no dependencies.
//
// Everything that crosses the WebView2 boundary goes through here, so hostile input must only ever
// produce "no value": the parser never throws on bad text, never recurses past kMaxDepth containers and
// refuses oversized input before looking at it.
#pragma once

#include <algorithm>
#include <charconv>
#include <cmath>
#include <concepts>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <functional>
#include <initializer_list>
#include <limits>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <variant>
#include <vector>

namespace house {

/// Length in bytes of the well-formed UTF-8 sequence at `at`, or 0 (overlong, surrogate, truncated, > U+10FFFF).
[[nodiscard]] inline std::size_t utf8_sequence(std::string_view text, std::size_t at) noexcept {
    const auto byte = [&](std::size_t i) -> unsigned {
        return at + i < text.size() ? static_cast<unsigned char>(text[at + i]) : 0U;
    };
    const auto tail = [&](std::size_t i) { return (byte(i) & 0xC0U) == 0x80U; };
    if (at >= text.size()) return 0;
    const unsigned lead = byte(0), next = byte(1);
    if (lead < 0x80U) return 1;
    if (lead >= 0xC2U && lead <= 0xDFU) return tail(1) ? 2 : 0;
    if (lead >= 0xE0U && lead <= 0xEFU) {
        if (!tail(1) || !tail(2)) return 0;
        if (lead == 0xE0U && next < 0xA0U) return 0;
        if (lead == 0xEDU && next > 0x9FU) return 0;
        return 3;
    }
    if (lead >= 0xF0U && lead <= 0xF4U) {
        if (!tail(1) || !tail(2) || !tail(3)) return 0;
        if (lead == 0xF0U && next < 0x90U) return 0;
        if (lead == 0xF4U && next > 0x8FU) return 0;
        return 4;
    }
    return 0;
}

[[nodiscard]] inline bool is_valid_utf8(std::string_view text) noexcept {
    for (std::size_t at = 0; at < text.size();) {
        const std::size_t step = utf8_sequence(text, at);
        if (step == 0) return false;
        at += step;
    }
    return true;
}

class Json {
public:
    using Array = std::vector<Json>;
    using Object = std::map<std::string, Json, std::less<>>;

    static constexpr int kMaxDepth = 32;                              ///< nested arrays / objects
    static constexpr std::size_t kMaxInput = std::size_t{4} << 20;    ///< bytes of text accepted by parse()

    Json() noexcept = default;
    Json(std::nullptr_t) noexcept {}
    /// Only a real bool: a pointer must never turn into `true`.
    template <typename T> requires std::same_as<T, bool>
    Json(T value) noexcept : value_(value) {}
    template <typename T> requires (std::integral<T> && !std::same_as<T, bool>)
    Json(T value) noexcept : value_(static_cast<double>(value)) {}
    template <typename T> requires std::floating_point<T>
    Json(T value) noexcept : value_(static_cast<double>(value)) {}
    Json(const char* value) : value_(std::string(value != nullptr ? value : "")) {}
    Json(std::string_view value) : value_(std::string(value)) {}
    Json(std::string value) noexcept : value_(std::move(value)) {}
    Json(Array value) noexcept : value_(std::move(value)) {}
    Json(Object value) noexcept : value_(std::move(value)) {}

    [[nodiscard]] static Json array(std::initializer_list<Json> items = {}) { return Json(Array(items)); }
    [[nodiscard]] static Json object(std::initializer_list<Object::value_type> items = {}) { return Json(Object(items)); }

    [[nodiscard]] bool is_null() const noexcept { return std::holds_alternative<std::nullptr_t>(value_); }
    [[nodiscard]] bool is_bool() const noexcept { return std::holds_alternative<bool>(value_); }
    [[nodiscard]] bool is_number() const noexcept { return std::holds_alternative<double>(value_); }
    [[nodiscard]] bool is_string() const noexcept { return std::holds_alternative<std::string>(value_); }
    [[nodiscard]] bool is_array() const noexcept { return std::holds_alternative<Array>(value_); }
    [[nodiscard]] bool is_object() const noexcept { return std::holds_alternative<Object>(value_); }

    // Accessors never throw and never convert between types: the wrong type gives the fallback.
    [[nodiscard]] bool as_bool(bool fallback = false) const noexcept {
        const bool* v = std::get_if<bool>(&value_);
        return v != nullptr ? *v : fallback;
    }
    [[nodiscard]] double as_double(double fallback = 0.0) const noexcept {
        const double* v = std::get_if<double>(&value_);
        return v != nullptr && std::isfinite(*v) ? *v : fallback;
    }
    /// Truncates towards zero; out of range gives the fallback.
    [[nodiscard]] int as_int(int fallback = 0) const noexcept {
        const double* v = std::get_if<double>(&value_);
        if (v == nullptr || !(*v > -2147483649.0 && *v < 2147483648.0)) return fallback;
        return static_cast<int>(*v);
    }
    [[nodiscard]] const std::string& as_string() const noexcept {
        static const std::string empty;
        const std::string* v = std::get_if<std::string>(&value_);
        return v != nullptr ? *v : empty;
    }
    [[nodiscard]] const Array& as_array() const noexcept {
        static const Array empty;
        const Array* v = std::get_if<Array>(&value_);
        return v != nullptr ? *v : empty;
    }
    [[nodiscard]] const Object& as_object() const noexcept {
        static const Object empty;
        const Object* v = std::get_if<Object>(&value_);
        return v != nullptr ? *v : empty;
    }

    /// The member, or nullptr when absent (or when this is no object).
    [[nodiscard]] const Json* find(std::string_view key) const noexcept {
        const Object* v = std::get_if<Object>(&value_);
        if (v == nullptr) return nullptr;
        const auto it = v->find(key);
        return it != v->end() ? &it->second : nullptr;
    }
    [[nodiscard]] bool has(std::string_view key) const noexcept { return find(key) != nullptr; }
    /// The member, or a shared null.
    [[nodiscard]] const Json& get(std::string_view key) const noexcept {
        const Json* v = find(key);
        return v != nullptr ? *v : null_value();
    }
    /// The element, or a shared null.
    [[nodiscard]] const Json& at(std::size_t index) const noexcept {
        const Array& v = as_array();
        return index < v.size() ? v[index] : null_value();
    }
    [[nodiscard]] std::size_t size() const noexcept {
        if (const Array* a = std::get_if<Array>(&value_)) return a->size();
        if (const Object* o = std::get_if<Object>(&value_)) return o->size();
        return 0;
    }

    /// Adds or replaces a member; a value that is no object becomes one.
    Json& set(std::string key, Json value) {
        if (!is_object()) value_ = Object{};
        std::get<Object>(value_).insert_or_assign(std::move(key), std::move(value));
        return *this;
    }
    /// Appends an element; a value that is no array becomes one.
    Json& push_back(Json value) {
        if (!is_array()) value_ = Array{};
        std::get<Array>(value_).push_back(std::move(value));
        return *this;
    }

    [[nodiscard]] bool operator==(const Json& other) const { return value_ == other.value_; }

    /// Compact JSON that is also a valid JavaScript literal, or nullopt for NaN / Infinity / too deep.
    /// Broken UTF-8 inside a string becomes U+FFFD, so the result is always well-formed.
    [[nodiscard]] std::optional<std::string> try_dump() const {
        std::string out;
        if (!write(out, 0)) return std::nullopt;
        return out;
    }
    /// As try_dump(), with "" (which is never valid JSON) in place of nullopt.
    [[nodiscard]] std::string dump() const { return try_dump().value_or(std::string{}); }

    /// `text` as a quoted, escaped JSON string.
    [[nodiscard]] static std::string quote(std::string_view text) {
        std::string out;
        write_string(out, text);
        return out;
    }

    /// One complete JSON document (RFC 8259), or nullopt.
    [[nodiscard]] static std::optional<Json> parse(std::string_view text, std::size_t max_input = kMaxInput) {
        if (text.size() > max_input) return std::nullopt;
        Parser parser{text};
        Json value;
        parser.skip_space();
        if (!parser.value(value, 0)) return std::nullopt;
        parser.skip_space();
        if (parser.at != text.size()) return std::nullopt;
        return value;
    }

private:
    [[nodiscard]] static const Json& null_value() noexcept {
        static const Json none;
        return none;
    }

    static void write_string(std::string& out, std::string_view text) {
        static constexpr char hex[] = "0123456789abcdef";
        out.push_back('"');
        for (std::size_t at = 0; at < text.size();) {
            const std::size_t step = utf8_sequence(text, at);
            if (step == 0) {
                out += "\xEF\xBF\xBD";
                ++at;
                continue;
            }
            if (step > 1) {
                const std::string_view part = text.substr(at, step);
                // Line separators end a string literal in older JavaScript.
                if (part == "\xE2\x80\xA8") out += "\\u2028";
                else if (part == "\xE2\x80\xA9") out += "\\u2029";
                else out += part;
                at += step;
                continue;
            }
            const char c = text[at++];
            switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default: {
                const unsigned code = static_cast<unsigned char>(c);
                if (code < 0x20U || code == 0x7FU) {
                    out += "\\u00";
                    out.push_back(hex[code >> 4U]);
                    out.push_back(hex[code & 0xFU]);
                } else {
                    out.push_back(c);
                }
            }
            }
        }
        out.push_back('"');
    }

    static bool write_number(std::string& out, double value) {
        if (!std::isfinite(value)) return false;
        char buffer[40];
        std::to_chars_result done{};
        if (std::trunc(value) == value && std::abs(value) < 9007199254740992.0) {
            done = std::to_chars(buffer, buffer + sizeof buffer, static_cast<std::int64_t>(value));
        } else {
            done = std::to_chars(buffer, buffer + sizeof buffer, value);       // shortest that reads back exactly
        }
        if (done.ec != std::errc{}) return false;
        out.append(buffer, done.ptr);
        return true;
    }

    [[nodiscard]] bool write(std::string& out, int depth) const {
        if (is_null()) { out += "null"; return true; }
        if (const bool* b = std::get_if<bool>(&value_)) { out += *b ? "true" : "false"; return true; }
        if (const double* d = std::get_if<double>(&value_)) return write_number(out, *d);
        if (const std::string* s = std::get_if<std::string>(&value_)) { write_string(out, *s); return true; }
        if (depth >= kMaxDepth) return false;
        bool first = true;
        if (const Array* items = std::get_if<Array>(&value_)) {
            out.push_back('[');
            for (const Json& item : *items) {
                if (!first) out.push_back(',');
                first = false;
                if (!item.write(out, depth + 1)) return false;
            }
            out.push_back(']');
            return true;
        }
        out.push_back('{');
        for (const auto& [key, item] : as_object()) {
            if (!first) out.push_back(',');
            first = false;
            write_string(out, key);
            out.push_back(':');
            if (!item.write(out, depth + 1)) return false;
        }
        out.push_back('}');
        return true;
    }

    struct Parser {
        std::string_view text;
        std::size_t at = 0;

        explicit Parser(std::string_view source) noexcept : text(source) {}

        [[nodiscard]] char peek() const noexcept { return at < text.size() ? text[at] : '\0'; }
        [[nodiscard]] bool digit() const noexcept { return peek() >= '0' && peek() <= '9'; }
        bool take(char c) noexcept {
            if (at >= text.size() || text[at] != c) return false;
            ++at;
            return true;
        }
        bool word(std::string_view expected) noexcept {
            if (text.substr(at, expected.size()) != expected) return false;
            at += expected.size();
            return true;
        }
        void skip_space() noexcept {
            while (at < text.size() && (text[at] == ' ' || text[at] == '\t' || text[at] == '\n' || text[at] == '\r')) ++at;
        }

        bool value(Json& out, int depth) {
            switch (peek()) {
            case 'n': return word("null");
            case 't': out = Json(true); return word("true");
            case 'f': out = Json(false); return word("false");
            case '"': {
                std::string s;
                if (!string(s)) return false;
                out = Json(std::move(s));
                return true;
            }
            case '[': return depth < kMaxDepth && array(out, depth);
            case '{': return depth < kMaxDepth && object(out, depth);
            default: return number(out);
            }
        }

        bool array(Json& out, int depth) {
            ++at;
            Array items;
            skip_space();
            if (!take(']')) {
                for (;;) {
                    Json item;
                    skip_space();
                    if (!value(item, depth + 1)) return false;
                    items.push_back(std::move(item));
                    skip_space();
                    if (take(']')) break;
                    if (!take(',')) return false;
                }
            }
            out = Json(std::move(items));
            return true;
        }

        bool object(Json& out, int depth) {
            ++at;
            Object items;
            skip_space();
            if (!take('}')) {
                for (;;) {
                    std::string key;
                    skip_space();
                    if (!string(key)) return false;
                    skip_space();
                    if (!take(':')) return false;
                    skip_space();
                    Json item;
                    if (!value(item, depth + 1)) return false;
                    items.insert_or_assign(std::move(key), std::move(item));       // the last one wins, as in JavaScript
                    skip_space();
                    if (take('}')) break;
                    if (!take(',')) return false;
                }
            }
            out = Json(std::move(items));
            return true;
        }

        bool number(Json& out) {
            const std::size_t start = at;
            take('-');
            if (!take('0')) {
                if (!digit()) return false;
                while (digit()) ++at;
            }
            if (take('.')) {
                if (!digit()) return false;
                while (digit()) ++at;
            }
            if (take('e') || take('E')) {
                if (!take('+')) take('-');
                if (!digit()) return false;
                while (digit()) ++at;
            }
            const std::string_view token = text.substr(start, at - start);
            double parsed = 0;
#if defined(_MSC_VER) || defined(__cpp_lib_to_chars)
            const auto done = std::from_chars(token.data(), token.data() + token.size(), parsed);
            if (done.ec != std::errc{} || done.ptr != token.data() + token.size()) return false;
#else
            parsed = std::strtod(std::string(token).c_str(), nullptr);       // the grammar was checked above
#endif
            if (!std::isfinite(parsed)) return false;
            out = Json(parsed);
            return true;
        }

        bool hex4(unsigned& out) noexcept {
            if (text.size() - at < 4) return false;
            out = 0;
            for (int i = 0; i < 4; ++i) {
                const char c = text[at++];
                unsigned digit_value = 0;
                if (c >= '0' && c <= '9') digit_value = static_cast<unsigned>(c - '0');
                else if (c >= 'a' && c <= 'f') digit_value = static_cast<unsigned>(c - 'a') + 10U;
                else if (c >= 'A' && c <= 'F') digit_value = static_cast<unsigned>(c - 'A') + 10U;
                else return false;
                out = out * 16U + digit_value;
            }
            return true;
        }

        static void append_utf8(std::string& out, unsigned code) {
            const auto put = [&out](unsigned byte) { out.push_back(static_cast<char>(static_cast<unsigned char>(byte))); };
            if (code < 0x80U) {
                put(code);
            } else if (code < 0x800U) {
                put(0xC0U | (code >> 6U));
                put(0x80U | (code & 0x3FU));
            } else if (code < 0x10000U) {
                put(0xE0U | (code >> 12U));
                put(0x80U | ((code >> 6U) & 0x3FU));
                put(0x80U | (code & 0x3FU));
            } else {
                put(0xF0U | (code >> 18U));
                put(0x80U | ((code >> 12U) & 0x3FU));
                put(0x80U | ((code >> 6U) & 0x3FU));
                put(0x80U | (code & 0x3FU));
            }
        }

        /// After "\u". A lone surrogate becomes U+FFFD: JavaScript's slice() can cut an emoji in half, and
        /// one such title must not cost the whole message.
        bool unicode_escape(std::string& out) {
            unsigned code = 0;
            if (!hex4(code)) return false;
            if (code >= 0xD800U && code <= 0xDBFFU) {
                const std::size_t back = at;
                unsigned low = 0;
                if (take('\\') && take('u')) {
                    if (!hex4(low)) return false;
                    if (low >= 0xDC00U && low <= 0xDFFFU) {
                        append_utf8(out, 0x10000U + ((code - 0xD800U) << 10U) + (low - 0xDC00U));
                        return true;
                    }
                }
                at = back;
                code = 0xFFFDU;
            } else if (code >= 0xDC00U && code <= 0xDFFFU) {
                code = 0xFFFDU;
            }
            append_utf8(out, code);
            return true;
        }

        bool string(std::string& out) {
            if (!take('"')) return false;
            while (at < text.size()) {
                const char c = text[at];
                if (c == '"') { ++at; return true; }
                if (c == '\\') {
                    ++at;
                    if (at >= text.size()) return false;
                    switch (text[at++]) {
                    case '"': out.push_back('"'); break;
                    case '\\': out.push_back('\\'); break;
                    case '/': out.push_back('/'); break;
                    case 'b': out.push_back('\b'); break;
                    case 'f': out.push_back('\f'); break;
                    case 'n': out.push_back('\n'); break;
                    case 'r': out.push_back('\r'); break;
                    case 't': out.push_back('\t'); break;
                    case 'u':
                        if (!unicode_escape(out)) return false;
                        break;
                    default: return false;
                    }
                    continue;
                }
                if (static_cast<unsigned char>(c) < 0x20U) return false;
                const std::size_t step = utf8_sequence(text, at);
                if (step == 0) return false;
                out.append(text, at, step);
                at += step;
            }
            return false;
        }
    };

    std::variant<std::nullptr_t, bool, double, std::string, Array, Object> value_{nullptr};
};

}  // namespace house
