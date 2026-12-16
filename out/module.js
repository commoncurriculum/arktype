import { parseSync, rawTransferSupported } from "oxc-parser";
import { decode } from "@jridgewell/sourcemap-codec";
import { ModuleScopes, walk } from "./scope.js";
import { markedStrategyOf, strategyMarker } from "./strategies.js";
export const allowDropNarrowMarker = "@ark-allow-drop-narrow";
const emptyLineSet = new Set();
const emptySuppressions = {
    nodes: [],
    leadingLines: emptyLineSet,
    trailingLines: emptyLineSet
};
export class SourceModule {
    id;
    // the id as messages print it
    path;
    source;
    program;
    scopes;
    parseErrors;
    // nodes a `// @ark-runtime` comment leads, whose sites run on arktype
    islands;
    // markers no node follows
    strayMarkers = [];
    // nodes a `// @ark-strategy <name>` comment leads, with the name
    strategyMarks;
    strayStrategyMarkers = [];
    // `// @ark-allow-drop-narrow` suppressions in this module
    allowDropNarrows;
    lineStarts;
    // where a tool that transpiled the source before the build maps its lines
    mappings;
    constructor(id, source, path, mappings) {
        this.id = id;
        this.path = path;
        this.source = source;
        this.mappings = mappings ? decode(mappings) : undefined;
        const result = parseModule(id, source);
        this.program = result.program;
        this.parseErrors = result.errors.map(e => e.message);
        this.scopes = new ModuleScopes(this.program);
        this.islands =
            source.includes(islandMarker) ?
                markedBy(this.program, source, result.comments, this.strayMarkers, 
                // what follows it is a reason, as `// @ark-runtime its shape is loaded`
                comment => comment.split(/\s/, 1)[0] === islandMarker || undefined).map(([node]) => node)
                : [];
        this.strategyMarks =
            source.includes(strategyMarker) ?
                markedBy(this.program, source, result.comments, this.strayStrategyMarkers, markedStrategyOf).map(([node, name, comment]) => ({ node, name, comment }))
                : [];
        this.allowDropNarrows =
            source.includes(allowDropNarrowMarker) ?
                dropNarrowSuppressionsOf(this.program, source, result.comments, offset => this.lineAndColumnOf(offset)[0])
                : emptySuppressions;
    }
    lineAndColumnOf(offset) {
        this.lineStarts ??= computeLineStarts(this.source);
        let low = 0;
        let high = this.lineStarts.length - 1;
        while (low < high) {
            const mid = (low + high + 1) >> 1;
            if (this.lineStarts[mid] <= offset)
                low = mid;
            else
                high = mid - 1;
        }
        const column = offset - this.lineStarts[low];
        // the last segment starting at or before the column, sorted by column
        let mapped;
        for (const segment of this.mappings?.[low] ?? []) {
            if (segment[0] > column)
                break;
            if (segment.length > 1)
                mapped = segment;
        }
        return mapped ?
            [mapped[2] + 1, mapped[3] + column - mapped[0] + 1]
            : [low + 1, column + 1];
    }
    positionOf(span) {
        const [line, column] = this.lineAndColumnOf(span.start);
        return `${this.path}:${line}:${column}`;
    }
    textOf(span) {
        return this.source.slice(span.start, span.end);
    }
    snippetOf(span) {
        const text = this.textOf(span).replace(/\s*\n\s*/g, " ");
        return text.length > 60 ? `${text.slice(0, 59)}…` : text;
    }
}
const parse = (id, source, lang) => parseCode(id, source, {
    lang,
    sourceType: /\.c[jt]s$/.test(id) ? "commonjs" : "module",
    preserveParens: false
});
// a module's tree, read in the language its id names
export const parseModule = (id, source) => {
    const result = parse(id, source, langOf(id));
    // Next and other tools allow JSX in a .js module
    if (result.errors.length && id.endsWith(".js")) {
        const jsx = parse(id, source, "jsx");
        if (!jsx.errors.length)
            return jsx;
    }
    return result;
};
// oxc's raw transfer reads a tree several times faster than its JSON, through
// a buffer reserving 6 GiB of address space, which Windows commits
let readsRaw = process.platform !== "win32" && rawTransferSupported();
// Raw transfer ends the process, with a panic nothing here can catch ("out of
// memory" in oxc_allocator), on a module of several thousand import
// declarations: in oxc-parser 0.153.0, 4,500 are read and 5,000 aren't,
// whatever they import. A module of 2,000 definitions a default build wrote
// imports about 6,000 units, each on a line of its own. Its tree is read as
// JSON, which reads any number: this many mentions of `import` is well under
// what fails, and a text too short to hold them isn't searched
const maxRawImports = 2048;
const importsWithinRaw = (source) => {
    // `import"a";`, the shortest there is
    if (source.length < maxRawImports * 10)
        return true;
    let mentions = 0;
    for (let at = source.indexOf("import"); at !== -1; at = source.indexOf("import", at + 6))
        if (++mentions > maxRawImports)
            return false;
    return true;
};
export const parseCode = (id, source, options) => {
    if (readsRaw && importsWithinRaw(source)) {
        try {
            return parseSync(id, source, {
                ...options,
                experimentalRawTransfer: true
            });
        }
        catch (e) {
            // a process that can't reserve the buffer reads JSON
            if (!(e instanceof RangeError))
                throw e;
            readsRaw = false;
        }
    }
    return parseSync(id, source, options);
};
export const langOf = (id) => /\.[cm]?tsx$/.test(id) ? "tsx"
    : /\.[cm]?ts$/.test(id) ? "ts"
        : /\.jsx$/.test(id) ? "jsx"
            : "js";
const islandMarker = "@ark-runtime";
// each node a line comment a marker reads leads, with what it read of it
const markedBy = (program, source, comments, strays, readMarker) => {
    const result = [];
    const whitespace = /\s*/y;
    for (let i = 0; i < comments.length; i++) {
        const comment = comments[i];
        const read = comment.type === "Line" ? readMarker(comment.value.trim()) : undefined;
        if (read === undefined)
            continue;
        let start = comment.end;
        for (let j = i + 1;; j++) {
            whitespace.lastIndex = start;
            start += whitespace.exec(source)[0].length;
            if (comments[j]?.start !== start)
                break;
            start = comments[j].end;
        }
        let island;
        // the outermost node starting where the comment's next token does
        walk(program, node => {
            if (island)
                return false;
            if (node.start === start && node.type !== "Program")
                island = node;
            return !island && node.start <= start && start < node.end;
        });
        if (island)
            result.push([island, read, comment]);
        else
            strays.push(comment);
    }
    return result;
};
const isAllowDropNarrowComment = (value) => {
    const trimmed = value.trim();
    if (!trimmed.startsWith(allowDropNarrowMarker))
        return false;
    const next = trimmed[allowDropNarrowMarker.length];
    return next === undefined || /[\s:]/.test(next);
};
const dropNarrowSuppressionsOf = (program, source, comments, lineOf) => {
    const nodes = [];
    const leadingLines = new Set();
    const trailingLines = new Set();
    const whitespace = /\s*/y;
    for (let i = 0; i < comments.length; i++) {
        const comment = comments[i];
        if ((comment.type !== "Line" && comment.type !== "Block") ||
            !isAllowDropNarrowComment(comment.value))
            continue;
        const lineStart = source.lastIndexOf("\n", comment.start - 1) + 1;
        const hasCodeBefore = source.slice(lineStart, comment.start).trim().length > 0;
        const lineEnd = source.indexOf("\n", comment.end);
        const hasCodeAfterOnLine = comment.type === "Block" &&
            !/^(?:[\s),;\]}]|\/\*[\S\s]*?\*\/)*(?:\/\/.*)?$/.test(source.slice(comment.end, lineEnd === -1 ? source.length : lineEnd));
        if (hasCodeBefore && !hasCodeAfterOnLine) {
            trailingLines.add(lineOf(comment.start));
            continue;
        }
        let start = comment.end;
        for (let j = i + 1;; j++) {
            whitespace.lastIndex = start;
            start += whitespace.exec(source)[0].length;
            if (comments[j]?.start !== start)
                break;
            start = comments[j].end;
        }
        let marked;
        walk(program, node => {
            if (marked)
                return false;
            if (node.start === start && node.type !== "Program")
                marked = node;
            return !marked && node.start <= start && start < node.end;
        });
        if (marked)
            nodes.push(marked);
        else if (source[start] === "." ||
            source.startsWith("?.", start) ||
            source[start] === "[")
            leadingLines.add(lineOf(start));
    }
    return { nodes, leadingLines, trailingLines };
};
const computeLineStarts = (source) => {
    const result = [0];
    for (let i = 0; i < source.length; i++)
        if (source[i] === "\n")
            result.push(i + 1);
    return result;
};
