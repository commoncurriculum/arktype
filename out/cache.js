import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { threadId } from "node:worker_threads";
import { arkPackageName, packageRootOf, projectOf, readFile } from "./host.js";
import { parsePackageManifest } from "./util.js";
export const emptySnapshot = (parent) => ({
    parent,
    reads: [],
    resolutions: [],
    asked: [],
    tsconfigs: [],
    given: []
});
export const hashOf = (text) => createHash("sha256").update(text).digest("base64url");
// what hashOf writes, so a name read from the cache, as an entry's snapshot
// is, names a file in its directory and no key every object has
const isHash = (name) => /^[\w-]{43}$/.test(name);
// the code writing an answer: arktype's packages by content, as a linked
// workspace or a repacked tarball changes it without a version, each as the
// package importing it resolves it, the precompiler's other dependencies by
// version, and the runtime
const fingerprintOf = () => {
    const parts = [process.version, process.platform, process.arch];
    const roots = [rootOf(fileURLToPath(import.meta.url))];
    for (const root of roots) {
        const manifestPath = join(root, "package.json");
        const { name, dependencies, peerDependencies, devDependencies } = parsePackageManifest(readFileSync(manifestPath, "utf8"), manifestPath);
        const files = [];
        collectCode(root, files);
        parts.push(name ?? root);
        for (const file of files.sort())
            parts.push(relative(root, file), hashOf(readFileSync(file, "utf8")));
        for (const dependency in {
            ...dependencies,
            ...peerDependencies,
            // from source (ark-ts), arktype's bundled workspace deps live here
            ...(fileURLToPath(import.meta.url).endsWith(".ts") && devDependencies)
        }) {
            const found = (arkPackageName.test(dependency) || dependency === "arksets") &&
                packageRootOf(dependency, root);
            if (found && !roots.includes(found))
                roots.push(found);
        }
    }
    for (const name of versionedDependencies) {
        const root = rootOf(fileURLToPath(import.meta.resolve(name)));
        const manifestPath = join(root, "package.json");
        parts.push(name, parsePackageManifest(readFileSync(manifestPath, "utf8"), manifestPath)
            .version ?? "");
    }
    return hashOf(parts.join("\n"));
};
const versionedDependencies = [
    "oxc-parser",
    "oxc-resolver",
    "magic-string",
    "@jridgewell/sourcemap-codec"
];
const rootOf = (file) => {
    let dir = dirname(file);
    while (!existsSync(join(dir, "package.json")))
        dir = dirname(dir);
    return dir;
};
const codeFile = /\.(?:[cm]?[jt]s|json)$/;
// a workspace package's tests and dependencies don't run as it precompiles
const collectCode = (dir, files) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== "node_modules" &&
                entry.name !== "__tests__" &&
                !entry.name.startsWith("."))
                collectCode(path, files);
        }
        else if (codeFile.test(entry.name))
            files.push(path);
    }
};
let fingerprint;
// names the directory of this code's answers, and versions a bundler's
// persistent cache, which a module's dependencies don't turn over as the
// code changes without a version
export const fingerprintOfCode = () => (fingerprint ??= fingerprintOf());
export const mtimeOf = (file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? -1;
// a cache's answers outlive the build: one in node_modules/.cache/ark under
// the project's root, as Vite keeps its own, for each version of the code,
// keeping a few recent siblings so distinct Node runtimes (like Electron's
// ESLint server and a CLI's Node) don't thrash each other's cache. Like Vite's,
// whoever writes it writes the bundle, so it's restored only from a build as
// trusted as the one reading it
export class AnswerCache {
    dir;
    // past which those written longest ago go
    static maxEntries = 50_000;
    // distinct runtime/code fingerprints kept side by side before pruning oldest
    static maxVersions = 4;
    constructor(cwd) {
        const version = fingerprintOfCode();
        const resolvedCwd = resolve(cwd);
        const project = projectOf(resolvedCwd);
        const base = existsSync(join(project, "package.json")) ? project : resolvedCwd;
        const root = join(base, "node_modules", ".cache", "ark");
        this.dir = join(root, version);
        mkdirSync(this.dir, { recursive: true });
        const siblings = readdirSync(root).filter(name => name !== version && isHash(name));
        const maxSiblings = Math.max(0, AnswerCache.maxVersions - 1);
        if (siblings.length > maxSiblings) {
            const paths = siblings.map(name => join(root, name));
            const mtimes = Object.fromEntries(paths.map(path => [path, mtimeOf(path)]));
            paths.sort((l, r) => mtimes[l] - mtimes[r]);
            for (const path of paths.slice(0, paths.length - maxSiblings))
                rmSync(path, { recursive: true, force: true });
        }
        const names = readdirSync(this.dir);
        if (names.length > AnswerCache.maxEntries) {
            const paths = names.map(name => join(this.dir, name));
            const mtimes = Object.fromEntries(paths.map(path => [path, mtimeOf(path)]));
            paths.sort((l, r) => mtimes[l] - mtimes[r]);
            for (const path of paths.slice(0, paths.length - AnswerCache.maxEntries / 2))
                rmSync(path, { force: true });
        }
    }
    // an answer stored for the key whose snapshot still holds
    get(key, holds) {
        const stored = this.read(`a-${key}`);
        if (stored && isHash(stored.snapshot) && holds(stored.snapshot))
            return stored.answer;
    }
    set(key, answer, snapshot) {
        this.write(`a-${key}`, JSON.stringify({ snapshot, answer }));
    }
    delete(key) {
        rmSync(join(this.dir, `a-${key}.json`), { force: true });
    }
    // named by content, so each read once
    snapshots = {};
    snapshot(id) {
        if (!isHash(id))
            return;
        return (this.snapshots[id] ??= this.read(`s-${id}`));
    }
    // named by its content, so a build writing it again writes the same file
    addSnapshot(snapshot) {
        const text = JSON.stringify(snapshot);
        const id = hashOf(text);
        this.write(`s-${id}`, text);
        return id;
    }
    // one cut short or changed since it was written reads as missing, and is
    // written again
    read(name) {
        let text;
        try {
            text = readFileSync(join(this.dir, `${name}.json`), "utf8");
        }
        catch {
            return;
        }
        const start = text.indexOf("\n") + 1;
        const body = text.slice(start);
        if (start && text.slice(0, start - 1) === hashOf(body))
            return JSON.parse(body);
    }
    // with its hash, and renamed into place once written, so a concurrent build
    // reads all of it or none, and the last of two writing it wins. Its temp
    // file is new, as one already there may link to a file outside the cache
    write(name, body) {
        const path = join(this.dir, `${name}.json`);
        const temp = `${path}.${process.pid}-${threadId}.tmp`;
        try {
            writeFileSync(temp, `${hashOf(body)}\n${body}`, { flag: "wx" });
            renameSync(temp, path);
        }
        catch {
            rmSync(temp, { force: true });
        }
    }
}
// whether each file and import a snapshot names reads and resolves the
// same, judged once each until a file it read changes or the build resets,
// and the build gave each module it names as given what it was given last
export const createSnapshotCheck = (cache, host, resolveInBundler) => {
    const holding = {};
    const mtimes = {};
    const hashes = {};
    const hashOfFile = (file) => {
        mtimes[file] = mtimeOf(file);
        const source = readFile(file);
        return source === undefined ? null : hashOf(source);
    };
    const targets = {};
    const tsconfigs = {};
    const answers = {};
    const holdsFrom = (id) => {
        const asked = [];
        // read from the cache, so no record's module is a key every object has
        const given = Object.create(null);
        for (let next = id; next !== undefined;) {
            const snapshot = cache.snapshot(next);
            if (!snapshot)
                return false;
            for (const [file, hash] of snapshot.reads)
                if ((hashes[file] ??= hashOfFile(file)) !== hash)
                    return false;
            for (const [importer, specifier, target] of snapshot.resolutions) {
                if ((targets[`${importer}\0${specifier}`] ??=
                    host.resolve(specifier, importer) ?? null) !== target)
                    return false;
            }
            for (const [importer, tsconfig] of snapshot.tsconfigs) {
                if ((tsconfigs[importer] ??= host.tsconfigOf?.(importer) ?? null) !==
                    tsconfig)
                    return false;
            }
            asked.push(...snapshot.asked);
            for (const [module, text] of snapshot.given)
                given[module] ??= text;
            next = snapshot.parent;
        }
        // last, as each question waits on the bundler's thread
        return (asked.every(([importer, specifier, target]) => (answers[`${importer}\0${specifier}`] ??=
            host.resolve(specifier, importer) ??
                resolveInBundler?.(specifier, importer) ??
                null) === target) && Object.entries(given));
    };
    return Object.assign((id, given) => {
        const stated = (holding[id] ??= holdsFrom(id));
        return (stated !== false &&
            stated.every(([module, text]) => given[module] === text));
    }, { mtimes });
};
