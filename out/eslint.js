import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { realPathOf } from "./host.js";
import { isProductionEnv, withEnvironment } from "./presets.js";
import { resolvePrecompileOptions, settingsPathsOf, withSettingsFile } from "./settings.js";
import { precompileJsonSchema } from "./settingsValidators.js";
import { createSyncPrecompiler } from "./worker.js";
const maxPrecompilers = 4;
// each configuration needs a thread of its own, apart from ESLint's, bounded
// as an LRU so long-running editor servers across config edits don't leak workers
const precompilersByOptions = new Map();
export const closePrecompilers = () => {
    for (const entry of precompilersByOptions.values())
        closeQuietly(entry);
    precompilersByOptions.clear();
};
const closeQuietly = (entry) => {
    try {
        entry.request("close");
    }
    catch {
        // worker may already have stopped; avoid aborting the current lint pass
    }
};
const touchPrecompiler = (key, entry) => {
    precompilersByOptions.delete(key);
    precompilersByOptions.set(key, entry);
    while (precompilersByOptions.size > maxPrecompilers) {
        const oldest = precompilersByOptions.entries().next().value;
        if (!oldest)
            break;
        precompilersByOptions.delete(oldest[0]);
        closeQuietly(oldest[1]);
    }
};
// what each settings file holds, or that it is missing. A thread reads them
// once to set its options, and they aren't files it reads through the host, so
// nothing else tells it one has since changed or been removed. They're read by
// content, as an edit may keep a file's size and, on a filesystem with coarse
// timestamps, its mtime too.
const settingsStampOf = (cwd) => settingsPathsOf(cwd)
    .map(path => {
    try {
        return `${path}:${createHash("sha256").update(readFileSync(path)).digest("base64")}`;
    }
    catch {
        return `${path}:missing`;
    }
})
    .join(",");
const settingsErrorModule = (id, error) => ({
    diagnostics: [
        {
            severity: "error",
            rule: "parse",
            file: id,
            start: 0,
            end: 0,
            line: 1,
            column: 1,
            message: error instanceof Error ? error.message : String(error),
            reasons: [],
            hint: undefined
        }
    ],
    sites: [],
    schemaKeys: []
});
const check = (opts, source, id) => {
    const key = JSON.stringify(opts);
    const settingsStamp = settingsStampOf(opts.cwd ?? process.cwd());
    const existing = precompilersByOptions.get(key);
    // a file read for an earlier lint may have changed the configuration, as may
    // ark.json or package.json
    let entry = existing;
    if (entry) {
        let stale = entry.settingsStamp !== settingsStamp;
        if (!stale) {
            try {
                stale = Boolean(entry.request("refresh"));
            }
            catch {
                stale = true;
            }
        }
        if (stale) {
            precompilersByOptions.delete(key);
            closeQuietly(entry);
            entry = undefined;
        }
    }
    if (!entry) {
        let precompilerOptions;
        try {
            precompilerOptions = withEnvironment(withSettingsFile(opts), {
                production: isProductionEnv(),
                testing: false
            });
            resolvePrecompileOptions(precompilerOptions);
        }
        catch (e) {
            return settingsErrorModule(id, e);
        }
        entry = {
            request: createSyncPrecompiler({ precompilerOptions }),
            settingsStamp
        };
    }
    touchPrecompiler(key, entry);
    return (entry.request("lint", source, id) ??
        check(opts, source, id));
};
// both rules read one result for each file a lint run parses
const checkedBySource = new WeakMap();
const filenameOf = (filename) => isAbsolute(filename) ? realPathOf(filename) : filename;
const checkOnce = (context) => {
    const { sourceCode } = context;
    const opts = {
        ...context.options[0],
        cwd: context.options[0]?.cwd ?? context.cwd
    };
    const key = JSON.stringify(opts);
    let checked = checkedBySource.get(sourceCode);
    if (!checked)
        checkedBySource.set(sourceCode, (checked = {}));
    return (checked[key] ??= check(opts, sourceCode.text, filenameOf(context.filename)));
};
const reporterOf = (severity, description) => ({
    meta: {
        type: "problem",
        docs: { description },
        // written from what ark.json takes, so the rule takes every option it does
        schema: [precompileJsonSchema]
    },
    create: context => ({
        "Program:exit": () => {
            const result = checkOnce(context);
            const file = filenameOf(context.filename);
            for (const diagnostic of result.diagnostics) {
                if (diagnostic.file !== file || diagnostic.severity !== severity)
                    continue;
                context.report({
                    loc: {
                        start: context.sourceCode.getLocFromIndex(diagnostic.start),
                        end: context.sourceCode.getLocFromIndex(diagnostic.end)
                    },
                    message: [
                        diagnostic.message,
                        ...diagnostic.reasons,
                        ...(diagnostic.hint ? [diagnostic.hint] : [])
                    ].join("\n")
                });
            }
        }
    })
});
export const plugin = {
    meta: { name: "@ark/aot" },
    rules: {
        precompilable: reporterOf("error", "Report what fails the build, like arktype definitions that cannot be precompiled, with the reasons why"),
        warnings: reporterOf("warning", "Report what the build warns about, like a problem allowUnsafe builds past")
    }
};
export const configs = {
    recommended: {
        // ESLint lints only JavaScript unless a configuration names other files
        files: ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"],
        plugins: { "@ark/aot": plugin },
        rules: {
            "@ark/aot/precompilable": "error",
            "@ark/aot/warnings": "warn"
        }
    }
};
