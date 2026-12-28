import Foundation

/// One piece of an answer. SwiftUI's `Text` styles only the marks inside a line, so headings, code
/// and tables are told apart here.
struct Block: Equatable {
    enum Kind { case text, heading, code }
    var kind: Kind
    var text: String

    static func parse(_ message: String) -> [Block] {
        let lines = message.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var blocks: [Block] = []
        var plain: [String] = []
        func endText() {
            let text = plain.joined(separator: "\n").trimmingCharacters(in: .newlines)
            if !text.isEmpty { blocks.append(Block(kind: .text, text: text)) }
            plain = []
        }
        var at = 0
        while at < lines.count {
            let line = lines[at]
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            at += 1
            if let fence = trimmed.prefixMatch(of: /(?:`{3,}|~{3,})/)?.output, !trimmed.dropFirst(fence.count).contains("`") {
                endText()
                var code: [String] = []
                // An answer that was cut short may never close it.
                while at < lines.count {
                    let next = lines[at].trimmingCharacters(in: .whitespaces)
                    at += 1
                    if next.count >= fence.count, next.allSatisfy({ $0 == fence.first }) { break }
                    code.append(lines[at - 1])
                }
                if !code.isEmpty { blocks.append(Block(kind: .code, text: code.joined(separator: "\n"))) }
            } else if let heading = trimmed.wholeMatch(of: /#{1,6}\s+(.+?)(?:\s+#+)?/)?.output.1 {
                endText()
                blocks.append(Block(kind: .heading, text: String(heading)))
            } else if at < lines.count, line.contains("|"), isTableRule(lines[at]) {
                // A watch is too narrow for columns: each row becomes a line.
                let header = cells(line)
                if header.contains(where: { !$0.isEmpty }) { plain.append("**\(row(header))**") }
                at += 1
                while at < lines.count, lines[at].contains("|") {
                    plain.append(row(cells(lines[at])))
                    at += 1
                }
            } else {
                plain.append(line)
            }
        }
        endText()
        return blocks
    }

    /// The line of dashes under a table's first row.
    private static func isTableRule(_ line: String) -> Bool {
        line.contains("|") && line.contains("-") && line.allSatisfy { "|-: \t".contains($0) }
    }

    private static func cells(_ line: String) -> [String] {
        var inner = Substring(line.replacingOccurrences(of: "\\|", with: "\u{0}").trimmingCharacters(in: .whitespaces))
        // The outer pipes are only the table's edges.
        if inner.hasPrefix("|") { inner.removeFirst() }
        if inner.hasSuffix("|") { inner.removeLast() }
        return inner.split(separator: "|", omittingEmptySubsequences: false)
            .map { $0.replacingOccurrences(of: "\u{0}", with: "|").trimmingCharacters(in: .whitespaces) }
    }

    /// An empty cell keeps its place, so the next value stays under its own heading.
    private static func row(_ cells: [String]) -> String {
        cells.map { $0.isEmpty ? "–" : $0 }.joined(separator: " · ")
    }
}
