// Keep UTF-16 offsets identical to VS Code, including inside multiline literals.
function scan(text) {
    const mask = text.split(""),
        issues = [],
        regions = [];
    const stack = [];
    let i = 0;
    function protect(start, end, closed) {
        regions.push([start, end]);
        for (let j = start; j < end; j++) if (mask[j] !== "\n") mask[j] = " ";
        if (!closed) issues.push([start, 1, "Unterminated comment or literal", "syntax"]);
    }
    while (i < text.length) {
        const start = i;
        if (text.startsWith("//", i)) {
            i = text.indexOf("\n", i);
            if (i < 0) i = text.length;
            protect(start, i, true);
        } else if (text.startsWith("/*", i)) {
            let depth = 1;
            i += 2;
            while (depth && i < text.length) {
                if (text.startsWith("/*", i)) {
                    depth++;
                    i += 2;
                } else if (text.startsWith("*/", i)) {
                    depth--;
                    i += 2;
                } else i++;
            }
            protect(start, i, !depth);
        } else {
            const raw = text[i] === "r" && /^r(#{0,255})"/.exec(text.slice(i));
            if (raw) {
                const end = text.indexOf('"' + raw[1], i + raw[0].length);
                i = end < 0 ? text.length : end + 1 + raw[1].length;
                protect(start, i, end >= 0);
            } else if (
                text[i] === '"' ||
                (text[i] === "'" &&
                    /^'(?:\\(?:u\{[\da-fA-F]+\}|x[\da-fA-F]{2}|.)|[^'\\\n])'/u.test(text.slice(i)))
            ) {
                const quote = text[i++];
                let closed = false;
                while (i < text.length) {
                    if (text[i] === "\\") i = Math.min(i + 2, text.length);
                    else if (text[i++] === quote) {
                        closed = true;
                        break;
                    }
                }
                protect(start, i, closed);
            } else {
                const c = text[i++];
                if ("([{".includes(c)) stack.push([start, c]);
                if (")]}".includes(c) && stack.pop()?.[1] !== "([{"[")]}".indexOf(c)])
                    issues.push([start, 1, "Unexpected " + c, "syntax"]);
            }
        }
    }
    for (const [pos, c] of stack) issues.push([pos, 1, "Unclosed " + c, "syntax"]);
    return { code: mask.join(""), issues, regions };
}

function analyze(text) {
    const { code, issues, regions } = scan(text);
    const symbols = new Map(),
        counts = new Map();
    for (const [name] of code.matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu))
        counts.set(name, (counts.get(name) || 0) + 1);
    for (const m of code.matchAll(
        /\b(fn|func|class|struct|interface|mod|enum|type|const|let|var)\s+(?:mut\s+)?([\p{L}_][\p{L}\p{N}_]*)/gu,
    )) {
        const [, kind, name] = m;
        symbols.set(name, kind);
        if (
            ["let", "var"].includes(kind) &&
            !name.startsWith("_") &&
            counts.get(name) === 1 &&
            !text.includes("{" + name) &&
            /^\s*[:=;]/.test(code.slice(m.index + m[0].length))
        )
            issues.push([
                m.index + m[0].length - name.length,
                name.length,
                "Unused binding " + name,
                "unused",
            ]);
    }
    for (const m of code.matchAll(/\b([\p{L}_][\p{L}\p{N}_]*)\s*:\s*[A-Z]\w*/gu))
        if (!symbols.has(m[1])) symbols.set(m[1], "parameter");
    for (const m of code.matchAll(/(?:==|!=)[ \t]+(?:true|false)\b/g))
        issues.push([
            m.index,
            m[0].length,
            "Consider using the boolean directly or negating it",
            "boolean",
        ]);
    for (const m of code.matchAll(/;[ \t]*;/g))
        issues.push([m.index + m[0].length - 1, 1, "Redundant semicolon", "semicolon"]);
    return { issues, symbols, regions, code };
}

// Only adjust structural indentation and whitespace outside comments and literals.
function format(text, tab) {
    const { code, regions, issues } = scan(text);
    if (issues.length) return text;
    let depth = 0,
        offset = 0,
        region = 0;
    return text
        .split("\n")
        .map((line) => {
            const start = offset;
            offset += line.length + 1;
            while (regions[region]?.[1] <= start) region++;
            const visible = code.slice(start, start + line.length);
            const indent = Math.max(0, depth - (visible.match(/^\s*([}\])]+)/)?.[1].length || 0));
            for (const c of visible) {
                if ("{[(".includes(c)) depth++;
                if ("}])".includes(c)) depth--;
            }
            if (regions[region]?.[0] < start) return line;
            const cr = line.endsWith("\r") ? "\r" : "";
            // Keep spaces before a newline when a literal continues onto the next line.
            const body = line.trimStart();
            if (!body) return cr;
            const left = line.length - line.trimStart().length;
            let right = left + body.length - cr.length;
            while (right > left && /[ \t]/.test(line[right - 1])) right--;
            while (regions[region]?.[1] <= start + line.length) region++;
            if (regions[region]?.[0] < start + line.length && regions[region][1] > start + line.length)
                right = line.length - cr.length;
            let result = tab.repeat(indent);
            for (let j = left; j < right; j++) {
                const ch = visible[j];
                if (
                    ch === "=" &&
                    !/[=!<>+\-*/%&|^:]/.test(visible[j - 1] || "") &&
                    !/[=>]/.test(visible[j + 1] || "") &&
                    j > left &&
                    j + 1 < right
                ) {
                    if (!/\s/.test(line[j - 1])) result += " ";
                    result += "=";
                    if (!/\s/.test(line[j + 1])) result += " ";
                } else {
                    if (ch === "{" && visible[j - 1] === ")") result += " ";
                    result += line[j];
                    if (
                        (ch === "," ||
                            (ch === ":" && visible[j - 1] !== ":" && visible[j + 1] !== ":")) &&
                        j + 1 < right &&
                        !/[\s)\]}]/.test(line[j + 1])
                    )
                        result += " ";
                }
            }
            return result + cr;
        })
        .join("\n");
}
module.exports = { analyze, format };
