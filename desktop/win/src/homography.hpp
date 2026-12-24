// homography.hpp - places a flat wall page on a perspective quad for DirectComposition. Portable C++20.
//
// Conventions (IDCompositionMatrixTransform3D, D2D_MATRIX_4X4_F): row vectors, row-major storage.
//     [x y 0 1] * M = [X Y Z w],  pixel = (X / w, Y / w)
// so translation sits in _41 _42 and the perspective divisor in _14 _24 _44. Origin top left, y down.
#pragma once

#include <cmath>
#include <initializer_list>
#include <optional>

namespace house {

struct Point2 {
    double x = 0;
    double y = 0;
};

template <typename T>
struct BasicMatrix4x4 {
    /// _11 _12 _13 _14  _21 ... _44. With T = float this is the memory layout of D2D_MATRIX_4X4_F.
    T m[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
};
/// What the compositor is given.
using Matrix4x4 = BasicMatrix4x4<float>;
/// The same matrix before it is rounded to float.
using Matrix4x4d = BasicMatrix4x4<double>;

static_assert(sizeof(Matrix4x4) == 16 * sizeof(float));

/// The perspective divisor at (x, y); positive means in front of the camera.
template <typename T>
[[nodiscard]] constexpr double projective_w(const BasicMatrix4x4<T>& t, double x, double y) noexcept {
    return x * static_cast<double>(t.m[3]) + y * static_cast<double>(t.m[7]) + static_cast<double>(t.m[15]);
}

/// Where the point (x, y, 0) lands, after the perspective division.
template <typename T>
[[nodiscard]] constexpr Point2 apply(const BasicMatrix4x4<T>& t, double x, double y) noexcept {
    const double w = projective_w(t, x, y);
    return {(x * static_cast<double>(t.m[0]) + y * static_cast<double>(t.m[4]) + static_cast<double>(t.m[12])) / w,
            (x * static_cast<double>(t.m[1]) + y * static_cast<double>(t.m[5]) + static_cast<double>(t.m[13])) / w};
}

/// The divisor (1 at the top left corner) must stay above this at every corner.
inline constexpr double kMinProjectiveW = 0.05;

/// (0,0) -> tl, (W,0) -> tr, (W,H) -> br, (0,H) -> bl, in double precision.
/// Nothing for sizes or corners that are not finite, for degenerate quads, and for quads that reach behind the camera.
[[nodiscard]] inline std::optional<Matrix4x4d> solve_homography_exact(double width, double height, Point2 tl, Point2 tr,
                                                                      Point2 br, Point2 bl) noexcept {
    for (const double v : {width, height, tl.x, tl.y, tr.x, tr.y, br.x, br.y, bl.x, bl.y}) {
        if (!std::isfinite(v)) return std::nullopt;
    }
    if (width <= 0 || height <= 0) return std::nullopt;

    // The unit square onto the quad (Heckbert), solved around the corner opposite the origin.
    const double dx1 = tr.x - br.x, dy1 = tr.y - br.y;
    const double dx2 = bl.x - br.x, dy2 = bl.y - br.y;
    const double sx = tl.x - tr.x + br.x - bl.x;
    const double sy = tl.y - tr.y + br.y - bl.y;
    const double det = dx1 * dy2 - dx2 * dy1;
    if (!std::isfinite(det) || std::abs(det) <= 1e-6) return std::nullopt;
    const double g = (sx * dy2 - sy * dx2) / det;
    const double h = (dx1 * sy - dy1 * sx) / det;
    // The divisor is 1 at the origin and linear, so the other three corners bound the whole page.
    for (const double w : {1 + g, 1 + h, 1 + g + h}) {
        if (!std::isfinite(w) || w <= kMinProjectiveW) return std::nullopt;
    }

    Matrix4x4d t;
    t.m[0] = (tr.x - tl.x + g * tr.x) / width;
    t.m[1] = (tr.y - tl.y + g * tr.y) / width;
    t.m[3] = g / width;
    t.m[4] = (bl.x - tl.x + h * bl.x) / height;
    t.m[5] = (bl.y - tl.y + h * bl.y) / height;
    t.m[7] = h / height;
    t.m[12] = tl.x;
    t.m[13] = tl.y;
    // The quad may still have collapsed onto a line through the origin corner: the full 3x3 must be invertible.
    const double full = t.m[0] * (t.m[5] - t.m[13] * t.m[7]) - t.m[1] * (t.m[4] - t.m[12] * t.m[7])
                      + t.m[3] * (t.m[4] * t.m[13] - t.m[12] * t.m[5]);
    if (!std::isfinite(full) || std::abs(full) * width * height <= 1e-6) return std::nullopt;
    return t;
}

/// As solve_homography_exact, rounded to the floats DirectComposition takes.
[[nodiscard]] inline std::optional<Matrix4x4> solve_homography(double width, double height, Point2 tl, Point2 tr,
                                                               Point2 br, Point2 bl) noexcept {
    const auto exact = solve_homography_exact(width, height, tl, tr, br, bl);
    if (!exact) return std::nullopt;
    Matrix4x4 out;
    for (int i = 0; i < 16; ++i) {
        out.m[i] = static_cast<float>(exact->m[i]);
        if (!std::isfinite(out.m[i])) return std::nullopt;
    }
    return out;
}

}  // namespace house
