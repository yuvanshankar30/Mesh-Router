import Foundation
import CoreGraphics

private extension CGPoint {
    nonisolated func squared(to p: CGPoint) -> Double {
        let dx = x - p.x, dy = y - p.y
        return dx * dx + dy * dy
    }

    nonisolated func toward(_ p: CGPoint, fraction: Double) -> CGPoint {
        CGPoint(x: x + (p.x - x) * fraction, y: y + (p.y - y) * fraction)
    }
}

private nonisolated struct Stroke {
    let centers: [CGPoint]
    let samples: [CGPoint]
    let length: Double
    let dwell: [Double]
    let near: [Double]
    let starts: [Double]
    let ends: [Double]

    init?(_ input: [TouchPoint], _ layout: KeyLayout) {
        guard layout.ready, (2...4096).contains(input.count) else { return nil }
        let pitch = layout.pitch
        let keys = layout.centers.map { CGPoint(x: $0.x / pitch, y: $0.y / pitch) }
        let points = input.map { CGPoint(x: $0.x / pitch, y: $0.y / pitch) }
        guard points.allSatisfy({ $0.x.isFinite && $0.y.isFinite }) else { return nil }
        var path = [points[0]]
        var distances = [0.0]
        var pauses = [Double](repeating: 0, count: 26)
        for i in 1..<points.count {
            let point = points[i]
            let d = sqrt(path.last!.squared(to: point))
            // Ignore sensor jitter while the finger stays on a key.
            if d > 0.10 || i == points.count - 1 {
                path.append(point)
                distances.append(distances.last! + d)
            }
            let dt = input[i].time - input[i - 1].time
            if dt > 0 && dt.isFinite && point.squared(to: points[i - 1]) < 0.06 {
                for j in keys.indices where point.squared(to: keys[j]) < 0.36 {
                    pauses[j] += min(dt, 0.15)
                }
            }
        }
        let total = distances.last!
        guard total.isFinite, total < 200 else { return nil }
        var resampled = [CGPoint]()
        var segment = 1
        // Arc length, independent of touch sampling frequency and finger speed.
        for i in 0...32 {
            let distance = total * Double(i) / 32
            while segment + 1 < path.count && distances[segment] < distance { segment += 1 }
            let a = distances[segment - 1], b = distances[segment]
            resampled.append(path[segment - 1].toward(path[segment], fraction: (distance - a) / max(b - a, 1e-9)))
        }
        centers = keys
        length = total
        samples = resampled
        dwell = pauses
        near = keys.map { key in resampled.reduce(100) { min($0, key.squared(to: $1)) } }
        starts = keys.map { $0.squared(to: points[0]) }
        ends = keys.map { $0.squared(to: points.last!) }
    }

    // Trace the ideal polyline once. Small shifts along the trace accommodate
    // rounded corners without letting the matcher skip an entire turn.
    func cost<C: Collection>(_ word: C, endpoints: Double, limit: Double) -> Double where C.Element == UInt8 {
        var last = -1, distance = 0.0, cost = endpoints
        for letter in word {
            let k = Int(letter | 32) - 97
            if last == k {
                cost += 0.12 - min(0.5, dwell[k] * 4)
            } else {
                cost += near[k] * 0.55
                if last >= 0 { distance += sqrt(centers[last].squared(to: centers[k])) }
            }
            last = k
        }
        let delta = (distance - length) / (1 + 0.10 * length)
        cost += 0.35 * delta * delta
        if cost > limit + 1 || abs(delta) > 4.5 { return .infinity }
        if distance == 0 { return cost + 3 * length * length }

        var i = 0, start = 0.0
        last = -1
        for letter in word {
            let k = Int(letter | 32) - 97
            defer { last = k }
            if last < 0 || last == k { continue }
            let a = centers[last], b = centers[k]
            let span = sqrt(a.squared(to: b))
            let end = start + span
            while i <= 32 {
                let at = Double(i) * distance / 32
                if at > end { break }
                let p = a.toward(b, fraction: (at - start) / max(span, 1e-9))
                var error = p.squared(to: samples[i])
                if i > 0 && i < 32 {
                    error = min(error, 0.07 + min(p.squared(to: samples[i - 1]), p.squared(to: samples[i + 1])))
                }
                cost += error * 0.32
                if cost > limit { return .infinity }
                i += 1
            }
            start = end
        }
        return cost
    }
}

nonisolated extension WordEngine {
    func swipe(_ path: [TouchPoint], before: String) -> [WordGuess] {
        let snapshot = vocabulary
        guard let stroke = Stroke(path, snapshot.keys) else { return [] }
        let context = context(before)
        var best = Candidates()
        func consider<C: Collection>(_ bytes: C, weight: Int, endpoints: Double, word: () -> String)
            where C.Element == UInt8 {
            let prior = Double(weight) * 0.007
            let limit = min(24, prior + 0.8 - best.cutoff)
            let cost = stroke.cost(bytes, endpoints: endpoints, limit: limit)
            guard cost <= limit else { return }
            let value = word()
            let bonus = context.contains(value) ? 0.8 : 0
            best.add(value, prior + bonus - cost)
        }
        lexicon.read { view in
            let starts = stroke.starts.indices.filter { stroke.starts[$0] < 2.25 }
            let ends = stroke.ends.indices.filter { stroke.ends[$0] < 2.25 }
            for a in starts.sorted(by: { stroke.starts[$0] < stroke.starts[$1] }) {
                for b in ends.sorted(by: { stroke.ends[$0] < stroke.ends[$1] }) {
                    let group = a * 26 + b
                    let endpoints = 2.2 * (stroke.starts[a] + stroke.ends[b])
                    for j in view.start(group)..<view.start(group + 1) {
                        let id = view.id(j)
                        if view.isAsIs(id) || view.isElsewhere(id, region) { continue }
                        consider(view.bytes(id), weight: view.weight(id), endpoints: endpoints) { view.word(id) }
                    }
                }
            }
        }
        snapshot.each { entry in
            guard let start = entry.bytes.first, let end = entry.bytes.last else { return }
            let endpoints = 2.2 * (stroke.starts[Int(start) - 97] + stroke.ends[Int(end) - 97])
            if endpoints < 8 {
                consider(entry.bytes, weight: entry.weight, endpoints: endpoints) { entry.word }
            }
        }
        return best.items
    }
}
