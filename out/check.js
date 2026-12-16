import { throwError } from "arktype/util";
import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { optedInPackagesOf, printablePathOf, realPathOf, scriptExtensions, transformedId } from "./host.js";
import { pluginCallLinesOf, pluginCallsIn, withPluginCalls } from "./pluginCalls.js";
import { renderDiagnostic } from "./diagnostics.js";
import { isProductionEnv, withEnvironment } from "./presets.js";
import { scanProgramSync, writeUnprunedMessage } from "./scan.js";
import { withSettingsFile } from "./settings.js";
import { SchemaStrategies } from "./strategies.js";
import { createSyncPrecompiler } from "./worker.js";
const nameASource = "Name a script, a directory holding scripts or a glob that matches some.";
// each of patterns matched nothing
export const writeNoSourcesMessage = (patterns, cwd) => `ark check was given ${patterns.join(", ")}, which ${patterns.length === 1 ? "matches" : "match"} no script in ${cwd}. ${nameASource}`;
// each of patterns holds scripts, but only in directories it skips
export const writeSkippedSourcesMessage = (patterns) => `ark check was given ${patterns.join(", ")}, which ${patterns.length === 1 ? "holds" : "hold"} scripts only in directories it skips (node_modules, and the out, dist and build of a project) or as declaration files. ${nameASource}`;
export const writeMissingTsconfigMessage = (tsconfig) => `The tsconfig ${tsconfig} can't be read. Name the tsconfig your build uses as --tsconfig, or remove it to check without one.`;
const defaultSources = ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"];
const isInNodeModules = (path) => /(^|[/\\])node_modules([/\\]|$)/.test(path);
// globSync tests a directory by its name and its path, and a file by its name
const isExcluded = (path) => isInNodeModules(path) || path.endsWith(".d.ts");
const buildOutputNames = new Set(["out", "dist", "build"]);
// out, dist and build are a project's build output where they sit beside its
// package.json or tsconfig.json, or at the root checked from. Anywhere else,
// like src/build/schema.ts, they're source the bundler transforms too, so a
// glob can't skip them by name alone and is filtered by where each is
const isProjectRoot = (dir, root) => dir === root ||
    existsSync(join(dir, "package.json")) ||
    existsSync(join(dir, "tsconfig.json"));
const isBuildOutput = (match, base, root) => {
    let dir = base;
    for (const segment of match.split(/[/\\]/)) {
        if (buildOutputNames.has(segment) && isProjectRoot(dir, root))
            return true;
        dir = join(dir, segment);
    }
    return false;
};
// the matches of globSync(patterns, { cwd: base }) outside a project's build output
const matchesIn = (patterns, base, root) => globSync(patterns, { cwd: base, exclude: isExcluded }).filter(match => !isBuildOutput(match, base, root));
const scriptFile = /\.(?:[cm]?[jt]s|[jt]sx)$/;
// a directory, as `src` or each of `src/**`, stands for the scripts it holds
const sourcesOf = (patterns, cwd) => {
    const files = new Set();
    const dirs = [];
    // a directory sorts before what it holds
    const matches = matchesIn(patterns, cwd, cwd)
        .map(match => realPathOf(resolve(cwd, match)))
        .sort();
    for (const path of matches) {
        const stat = statSync(path, { throwIfNoEntry: false });
        if (!stat)
            continue;
        if (!stat.isDirectory()) {
            if (scriptFile.test(path))
                files.add(path);
        }
        else if (!dirs.some(dir => path.startsWith(dir + sep)))
            dirs.push(path);
    }
    for (const dir of dirs) {
        for (const match of matchesIn(defaultSources, dir, cwd)) {
            const file = realPathOf(resolve(dir, match));
            // a directory may be named like a script, as src/Download.tsx/
            if (statSync(file, { throwIfNoEntry: false })?.isFile())
                files.add(file);
        }
    }
    return [...files].sort();
};
// whether a pattern matches scripts only where sourcesOf skips them, which
// isn't a typo
const holdsSkippedSources = (pattern, cwd) => {
    const exclude = isInNodeModules(pattern) ? undefined : isInNodeModules;
    return globSync(pattern, { cwd, exclude }).some(match => {
        const path = resolve(cwd, match);
        const stat = statSync(path, { throwIfNoEntry: false });
        if (!stat)
            return false;
        return stat.isDirectory() ?
            globSync(defaultSources, {
                cwd: path,
                exclude
            }).length > 0
            : scriptFile.test(path);
    });
};
// the scripts each pattern names, failing those that name none
const requiredSourcesOf = (patterns, cwd) => {
    const files = new Set();
    const unmatched = [];
    const skipped = [];
    for (const pattern of patterns) {
        const found = sourcesOf([pattern], cwd);
        if (found.length)
            for (const file of found)
                files.add(file);
        else if (holdsSkippedSources(pattern, cwd))
            skipped.push(pattern);
        else
            unmatched.push(pattern);
    }
    // a path or glob that holds nothing is a typo, which no rate would reveal
    if (unmatched.length || skipped.length) {
        throwError([
            unmatched.length && writeNoSourcesMessage(unmatched, cwd),
            skipped.length && writeSkippedSourcesMessage(skipped)
        ]
            .filter(Boolean)
            .join("\n"));
    }
    return [...files].sort();
};
// a component may read a validator as only its framework's compiled code shows
const componentsOf = (cwd) => matchesIn(["**/*.{svelte,vue,astro,mdx}"], cwd, cwd)
    .map(match => resolve(cwd, match))
    .filter(file => /\bimport\b/.test(readFileSync(file, "utf8")))
    .sort();
export const check = (patterns, opts) => {
    const cwd = realPathOf(opts?.cwd ?? process.cwd());
    const files = patterns.length ?
        requiredSourcesOf(patterns, cwd)
        : sourcesOf(defaultSources, cwd);
    // what the build's own plugin call passes, as in vite.config.ts
    const calls = pluginCallsIn(cwd);
    const given = opts ?? {};
    const precompilerOptions = withEnvironment(withSettingsFile({ ...withPluginCalls(calls, given), cwd }), {
        production: isProductionEnv(),
        testing: false
    });
    // one it can't find would otherwise check as though the project had none
    if (precompilerOptions.tsconfig &&
        !existsSync(resolve(cwd, precompilerOptions.tsconfig))) {
        throwError(writeMissingTsconfigMessage(resolve(cwd, precompilerOptions.tsconfig)));
    }
    const request = createSyncPrecompiler({ precompilerOptions });
    const report = {
        lines: pluginCallLinesOf(calls, given),
        sites: 0,
        accepted: 0,
        islands: 0,
        rate: 100,
        errorsOutsideSites: 0,
        errors: 0,
        files: files.length,
        diagnostics: []
    };
    // each key of schemas that chose for a definition of some file
    const choosing = new Set();
    // a script outside cwd the build transforms as one checked here imports it,
    // like a workspace package's source, whose refusals fail the build too
    const packages = optedInPackagesOf(cwd, precompilerOptions.dependencies, () => { });
    const root = realPathOf(cwd);
    const isOutside = (file) => {
        const path = relative(root, file);
        return path.startsWith("..") || isAbsolute(path);
    };
    const reached = new Set();
    try {
        for (let batch = files; batch.length;) {
            for (const file of batch) {
                const result = request("check", readFileSync(file, "utf8"), file);
                reportModule(report, result, file, cwd);
                for (const key of result.schemaKeys)
                    choosing.add(key);
            }
            batch = request("transformedImports", batch, packages).filter(file => isOutside(file) && !reached.has(file));
            for (const file of batch)
                reached.add(file);
            files.push(...batch);
        }
        report.files = files.length;
        // a key every file of which was checked, and none found to define a Type
        if (precompilerOptions.runtime !== "arktype") {
            const definitionless = new SchemaStrategies(precompilerOptions, "speed", realPathOf(cwd)).definitionlessIn(new Set(files.map(realPathOf)), choosing);
            report.lines.push(...definitionless);
            for (const message of definitionless)
                report.diagnostics.push({ severity: "error", message });
            report.errors += definitionless.length;
            report.errorsOutsideSites += definitionless.length;
        }
        // as a build reads each dependency importing arktype
        const { errors, warnings } = request("readDependencies", files);
        report.lines.push(...errors, ...warnings);
        for (const message of errors)
            report.diagnostics.push({ severity: "error", message });
        for (const message of warnings)
            report.diagnostics.push({ severity: "warning", message });
        report.errors += errors.length;
        report.errorsOutsideSites += errors.length;
        // as a production build prunes
        const unpruned = isProductionEnv() &&
            precompilerOptions.prune !== false &&
            unprunedMessageOf(files, cwd, request);
        if (unpruned) {
            report.lines.push(unpruned);
            report.diagnostics.push({ severity: "warning", message: unpruned });
        }
        if (precompilerOptions.runtime !== "arktype" &&
            !precompilerOptions.shadow) {
            const components = componentsOf(cwd);
            if (components.length) {
                report.lines.push(`${printablePathOf(cwd, components[0])}${components.length > 1 ? ` and ${countOf(components.length - 1, "other component")} aren't` : " isn't"} checked here, as the build checks a component once its framework compiles it`);
            }
        }
    }
    finally {
        request("close");
    }
    const precompiled = report.sites - report.islands;
    if (precompiled)
        report.rate = (100 * report.accepted) / precompiled;
    report.lines.push(summaryOf(report));
    return report;
};
// a module's diagnostics and sites as lines in source order, tallied into the report
const reportModule = (report, result, file, cwd) => {
    const path = printablePathOf(cwd, file);
    const sortedDiagnostics = [...result.diagnostics].sort((l, r) => l.start - r.start);
    for (const diagnostic of sortedDiagnostics) {
        report.diagnostics.push({
            severity: diagnostic.severity,
            rule: diagnostic.rule,
            file: printablePathOf(cwd, diagnostic.file),
            line: diagnostic.line,
            column: diagnostic.column,
            start: diagnostic.start,
            end: diagnostic.end,
            message: diagnostic.message,
            reasons: diagnostic.reasons,
            ...(diagnostic.hint !== undefined && { hint: diagnostic.hint })
        });
    }
    const entries = result.diagnostics.map(diagnostic => [
        diagnostic.start,
        renderDiagnostic({
            ...diagnostic,
            file: printablePathOf(cwd, diagnostic.file)
        })
    ]);
    const errors = result.diagnostics.filter(diagnostic => diagnostic.severity === "error");
    const isAt = (error, site) => error.file === file && error.start === site.start && error.end === site.end;
    // an accepted site can fail too, like one that throws a ParseError
    const failed = result.sites.filter(site => site.status === "rejected" || errors.some(error => isAt(error, site)));
    report.errors += errors.length;
    report.errorsOutsideSites += errors.filter(error => !failed.some(site => isAt(error, site))).length;
    for (const site of result.sites) {
        report.sites++;
        if (failed.includes(site))
            continue;
        if (site.status === "island")
            report.islands++;
        else
            report.accepted++;
        entries.push([
            site.start,
            `${path}:${site.line}:${site.column}  ${site.status}${site.strategy === undefined ? "" : `  ${site.strategy}`}`
        ]);
    }
    entries.sort((l, r) => l[0] - r[0]);
    for (const [, line] of entries)
        report.lines.push(line);
};
const summaryOf = (report) => {
    const summary = [
        `${countOf(report.sites, "site")} in ${countOf(report.files, "file")}: ${report.accepted} accepted (${report.rate.toFixed(1)}%)`
    ];
    if (report.islands)
        summary.push(countOf(report.islands, "runtime island"));
    if (report.errorsOutsideSites) {
        summary.push(`${countOf(report.errorsOutsideSites, "error")} outside a site`);
    }
    return summary.join(", ");
};
// a file a bundle doesn't hold, like a test, a story or a config
const unbundledFile = /(?:^|[/\\])__(?:tests|mocks)__[/\\]|\.(?:test|spec|bench|stories|config)\.[cm]?[jt]sx?$/;
// as far as --check can tell: it follows relative imports of scripts alone and reads no entry
const unprunedMessageOf = (files, cwd, request) => {
    const bundled = files.filter(file => !unbundledFile.test(file));
    const scanned = scanProgramSync("check", bundled.map(id => ({ id })), {
        resolve: (specifier, importer) => {
            if (!/^\.\.?\//.test(specifier))
                return null;
            const script = scriptOf(resolve(dirname(importer), specifier));
            return script && transformedId.test(script) ? script : null;
        },
        readFile: file => readFileSync(file, "utf8"),
        isTransformed: () => true,
        idOf: file => file,
        cwd
    });
    if (typeof scanned === "string")
        return writeUnprunedMessage(scanned);
    return request("scan", { ...scanned, entries: [] }).unpruned;
};
const scriptOf = (path) => [
    path,
    path.replace(/\.([cm]?)js(x?)$/, ".$1ts$2"),
    ...scriptExtensions.flatMap(extension => [
        path + extension,
        resolve(path, `index${extension}`)
    ])
].find(candidate => statSync(candidate, { throwIfNoEntry: false })?.isFile());
export const countOf = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;
