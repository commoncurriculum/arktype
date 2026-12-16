import { flatMorph, parsePackageManifest, throwError } from "./util.js";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { relative } from "node:path/posix";
import { createUnplugin } from "unplugin";
import { fingerprintOfCode } from "./cache.js";
import { emitDeclarations, refuseDeclare, writeDeclaredOutsideMessage } from "./declare.js";
import { issueFeatureReader, namesIssueFeature, writeIssueFeaturesInto } from "./features.js";
import { appendSourceMap, createDevelopmentHost, createNodeHost, dependencyOf, fileOf, islandDependencySpecifier, issueFeaturesFile, modulesLoadingArktype, optedInPackagesOf, precompiledDependencyOf, packageNameOf, printablePathOf, realPathOf, reportDiagnostics, readsNodes, resolvesToRuntime, runsOnArktype, resolvedVariantOf, readFile, rethrowAsBuildError, runtimePackages, runtimeSpecifiers, schemaSpecifier, throwBuildError, transformedFilterOf, variantSpecifierOf, writeIssueFeatures } from "./host.js";
import { conflictingPluginPhrase, writeConflictingPlugins, unbundledMessage, writePrecompiledDependencyMessage, writeBundledDependentMessage, writeBundledExternalMessage, writeExternalizedMessage, writeNextExternalMessage, writeFilelessImportMessage, writeLaterLoaderCommonJsMessage, writeLaterLoaderReadMessage, writeLaterTransformCommonJsMessage, writeLaterTransformReadMessage, writeLaterTransformRewroteMessage, writeLoadedFirstMessage, writeUncachedModuleMessage, writeUnbuiltReadMessage, writeUnwrittenModuleMessage, writeVariantImportMessage, writeUntransformedImportMessage, writeWatchedSettingsMessage, withAllowUnsafe } from "./messages.js";
import { definedOf, withEnvironment } from "./presets.js";
import { addLoaded, isAsset, programAsBuilt, scanProgram, unfoldedCallProblemOf, unreadBuiltOf, unreadDefineOf, unseenProblemOf, writeChoseSizeMessage, writeLargerMessage, writeUnseenMessage, writeUnprunedMessage, writeUnscannedFlatMessage } from "./scan.js";
import { pruneBeforePluginMessage, refusePrune, resolvePrecompileOptions, settingsFile, settingsFileOf, settingsPathsOf, withSettingsFile } from "./settings.js";
import { unwrite } from "./unwrite.js";
import { createAsyncPrecompiler, isOutOfMemory } from "./worker.js";
const unplugin = createUnplugin((opts, meta) => {
    if (!(meta.framework in declaringFrameworks))
        refuseDeclare(opts, meta.framework);
    // set here or in ark.json, as a host that can't prune would ignore it
    const refusePruneIn = (set) => {
        if (!(meta.framework in pruningFrameworks))
            refusePrune(set, meta.framework);
    };
    // Rollup's mark of a virtual module, which esbuild and Bun print as a NUL
    const virtual = meta.framework === "esbuild" || meta.framework === "bun" ? "" : "\0";
    const given = opts;
    // what ark.json is read with, the call's options and the root it's found from
    let settingsRead = given;
    // the worker applies the preset after the environment's defaults, known
    // once the bundler has read its config
    let set = withSettingsFile(given);
    refusePruneIn(set);
    opts = resolvePrecompileOptions(set);
    let environment;
    let workerOptions = set;
    // a worker of its own lets arktype take the program's configuration
    const create = () => createAsyncPrecompiler({ precompilerOptions: workerOptions });
    let precompiler = Promise.resolve(create());
    // what the precompiler can't resolve while it answers, the bundler may
    const requestResolving = (resolve, ...message) => precompiler
        .then(send => 
    // a dev server starts once, so it fails each request instead
    changedSettings && isServing ?
        throwBuildError(changedSettings)
        : send(message, resolve))
        .catch(rethrowAsBuildError);
    const request = (...message) => requestResolving(undefined, ...message);
    // a production bundle's scan. With nothing set for what its validators
    // are compiled for, one they'd leave larger than arktype would is written
    // for size where a browser loads it, read again by a worker with that
    // set, and warned of where the bundler doesn't say what it builds for. A
    // server's is left compiled, as its size is no one's wait
    const scanChoosing = async (resolve, program) => {
        const usage = (await requestResolving(resolve, "scan", program));
        const times = usage.timesArktype;
        if (times === undefined || environment?.browser === false)
            return usage;
        if (environment?.browser === undefined)
            return { ...usage, larger: writeLargerMessage(times) };
        // errors stay as they were written, as written for size they'd load a
        // runtime a runtime island can't build with
        chosen = {
            optimize: "size",
            ...(opts?.optimizeErrors === undefined && { optimizeErrors: "speed" })
        };
        updateWorker();
        return {
            ...(await requestResolving(resolve, "scan", program)),
            larger: writeChoseSizeMessage(times)
        };
    };
    const replace = (send) => {
        void send(["close"]).catch(() => undefined);
        return create();
    };
    const restart = () => {
        precompiler = precompiler.then(replace);
    };
    // what a build chose where its options left it to: validators written for
    // size, where a browser loads the bundle and they'd outweigh arktype compiled
    let chosen = {};
    const updateWorker = () => {
        // what's set, in the call or ark.json, isn't chosen over
        const chose = { ...chosen, ...definedOf(set) };
        const updated = environment ? withEnvironment(chose, environment) : chose;
        if (JSON.stringify(updated) === JSON.stringify(workerOptions))
            return;
        workerOptions = updated;
        restart();
    };
    const setEnvironment = (bundlerEnvironment) => {
        // compilers sharing the plugin, as Rsbuild's environments do, may not
        // agree on whether every bundle is an ES module or whether a browser loads it
        environment =
            environment ?
                {
                    ...bundlerEnvironment,
                    ...(environment.esm !== bundlerEnvironment.esm && { esm: undefined }),
                    ...(environment.browser !== bundlerEnvironment.browser && {
                        browser: undefined
                    })
                }
                : bundlerEnvironment;
        updateWorker();
    };
    // a changed file or configuration may need a new worker
    const reset = () => {
        checkSettings();
        precompiler = precompiler.then(async (send) => 
        // a config the worker can't read is reported at the next transform
        (await send(["reset"]).catch(() => false)) ? replace(send) : send);
    };
    // a build fails under settings it can't build with
    function startBuild() {
        reset();
        if (!changedSettings)
            return;
        // webpack and Rspack run this in the compiler's `make` hook, where a
        // rejection fails the whole compiler instead of the compilation, which
        // Next's dev server then waits on for good, so it's the compilation's
        // error there, as an error in a module is
        const { compilation } = this?.getNativeBuildContext?.() ?? {};
        if (compiler && compilation) {
            return void compilation.errors.push(new compiler.webpack.WebpackError(changedSettings));
        }
        throwBuildError(changedSettings);
    }
    // resolving arktype for a module outside node_modules doesn't wait on the
    // worker, which may wait on the bundler
    const readDependency = async (importer) => {
        const file = fileOf(importer);
        return dependencyOf(file) ?
            request("readDependency", file)
            : noDiagnostics();
    };
    let productionHost = createNodeHost(opts);
    let developmentHost;
    // resolves as the bundler's mode would, e.g. arktype/runtime in development
    let host = productionHost;
    let isDevelopment = false;
    const resolveIn = (isBundlerDevelopment) => {
        isDevelopment = isBundlerDevelopment;
        host =
            isDevelopment ?
                (developmentHost ??= createDevelopmentHost(opts))
                : productionHost;
    };
    const realCwd = () => realPathOf(opts?.cwd ?? process.cwd());
    let isStandalone = opts?.runtime !== "arktype";
    // a production bundle, or any with prune: true, leaves out what no read of it needs
    const prunesIn = (production) => isStandalone &&
        !opts?.shadow &&
        (opts?.prune === true || (production && opts?.prune !== false));
    let variant = resolvedVariantOf(opts);
    let packages = optedInPackagesOf(opts?.cwd ?? process.cwd(), opts?.dependencies);
    // arktype left to Node loads as itself, not as the runtime validators use
    const inlinedOf = (opts, packages) => opts.runtime !== "arktype" ?
        [
            ...runtimePackages,
            // shadow mode, which reads its validators as arktype's runtime
            ...(opts.shadow ? ["@ark/aot"] : []),
            ...packages,
            ...Object.keys(opts.dependencies ?? {}).filter(name => opts.dependencies[name] === "arktype")
        ]
        : packages;
    let inlined = inlinedOf(opts, packages);
    const transformedFilter = transformedFilterOf(packages);
    const applySettings = (read) => {
        settingsRead = read;
        set = withSettingsFile(read);
        refusePruneIn(set);
        opts = resolvePrecompileOptions(set);
        productionHost = createNodeHost(opts);
        developmentHost = undefined;
        resolveIn(isDevelopment);
        isStandalone = opts.runtime !== "arktype";
        variant = resolvedVariantOf(opts);
        packages = optedInPackagesOf(opts.cwd ?? process.cwd(), opts.dependencies);
        inlined = inlinedOf(opts, packages);
        Object.assign(transformedFilter, transformedFilterOf(packages));
        updateWorker();
    };
    // ark.json and the packages that opt in are found from the bundler's root unless cwd is set
    const setRoot = (root) => {
        if (given?.cwd !== undefined || root === (set.cwd ?? process.cwd()))
            return;
        applySettings({ ...given, cwd: root });
    };
    // Vite's, which restarts to read new settings into its config
    let server;
    // whether settings changed since the bundler cached a module it transformed
    let rewritesCached = false;
    // settings changed since the build read them, which it fails under until
    // they're restored or it restarts, where it can't build each module anew
    // with the bundler's options read under them
    let changedSettings;
    const checkSettings = () => {
        const cwd = settingsRead?.cwd ?? process.cwd();
        let read;
        let fixed;
        try {
            read = withSettingsFile(settingsRead);
            if (JSON.stringify(read) === JSON.stringify(set))
                return void (changedSettings = undefined);
            const resolved = resolvePrecompileOptions(read);
            // what Vite's config read of them
            fixed = JSON.stringify([
                inlinedOf(resolved, optedInPackagesOf(resolved.cwd ?? process.cwd(), resolved.dependencies)),
                resolved.allowUnsafe
            ]);
        }
        catch (e) {
            return void (changedSettings = e.message);
        }
        const redoes = meta.framework === "rollup" ||
            (meta.framework === "vite" &&
                (isServing ?
                    !!server && !environment?.testing
                    : fixed === JSON.stringify([inlined, opts?.allowUnsafe])));
        if (!redoes) {
            changedSettings = writeWatchedSettingsMessage(printablePathOf(realCwd(), settingsFileOf(cwd) ?? join(realCwd(), settingsFile)), meta.framework);
            return;
        }
        changedSettings = undefined;
        applySettings(settingsRead);
        // a shared module's text may change with them where its name doesn't
        for (const id in modules)
            delete modules[id];
        if (isServing)
            void server.restart();
        else
            rewritesCached = true;
    };
    const modules = {};
    const importersById = {};
    // Rollup and Rolldown resolve what these import relatively through it, as
    // Nitro's dev build leaves them to Node
    const resolvedFiles = new Set();
    const resolveFile = (specifier, importer) => {
        const file = host.resolve(specifier, importer);
        if (file)
            resolvedFiles.add(file);
        return file;
    };
    // the modules whose precompiled code read each file other than their own
    const dependentsByFile = {};
    // a persistent cache keeps a transformed module, but not the modules it wrote
    let compiler;
    let storeDir;
    // read once the bundler has applied its defaults
    const storeDirOf = () => {
        if (storeDir === undefined && compiler) {
            storeDir = storeDirIn(compiler.options.cache);
            if (storeDir)
                mkdirSync(storeDir, { recursive: true });
        }
        return storeDir;
    };
    // an external arktype loads apart from the runtime its validators use
    const checkExternal = (isExternal, problemOf, warn, specifiers = externalizableSpecifiers) => {
        if (!isStandalone || opts?.shadow)
            return;
        const specifier = specifiers.find(isExternal);
        if (!specifier)
            return;
        const problem = problemOf(specifier);
        if (opts?.allowUnsafe)
            warn(problem);
        else
            throwBuildError(withAllowUnsafe(problem));
    };
    const checkInputExternal = function (options) {
        checkExternal(specifier => isExternalIn(options.external, specifier), specifier => writeExternalizedMessage(specifier, "external"), message => this.warn(message));
    };
    // tsup and tsdown leave dependencies external through a plugin of their
    // own, which only the bundle shows
    const checkBundledExternals = async (bundle, warn = (message) => console.warn(message), noExternal) => {
        if (!isStandalone || opts?.shadow)
            return;
        const specifier = unsharedExternalOf(bundle);
        const problem = specifier ?
            writeBundledExternalMessage(specifier)
            : await bundledDependentProblemOf(bundle, noExternal);
        if (!problem)
            return;
        if (opts?.allowUnsafe)
            warn(problem);
        else
            throwBuildError(withAllowUnsafe(problem));
    };
    const bundledDependentProblemOf = async (bundle, noExternal) => {
        for (const external of bundle.externals) {
            if (externalizableSpecifiers.includes(external))
                continue;
            const importer = bundle.importerOf[external];
            const modules = externalModulesLoadingArktype(external, importer && isAbsolute(importer) ? dirname(importer) : realCwd());
            if (!modules.length)
                continue;
            const name = externalPackageOf(external);
            const bundling = writeBundledDependentMessage(name, noExternal);
            // what bundling it would then fail with, for one defining Types
            const [refusal] = (await Promise.all(modules
                .filter(module => dependencyOf(module)?.[1] === name)
                .map(readDependency))).flatMap(({ errors, warnings }) => [...errors, ...warnings]);
            // the setting it names has Vite's server bundle the package too
            return (!refusal ? bundling
                : noExternal ? refusal
                    : `${bundling}\n${refusal}`);
        }
    };
    // read once each, as each rebuild leaves the same dependencies external
    const modulesLoadingArktypeByExternal = {};
    const externalModulesLoadingArktype = (specifier, from) => (modulesLoadingArktypeByExternal[`${from}\0${specifier}`] ??=
        modulesLoadingArktype(isAbsolute(specifier) ? externalPackageOf(specifier) : specifier, from));
    const keepCompiler = (bundler) => {
        compiler = bundler;
        resolveIn(bundler.options.mode === "development");
        // a closed compiler releases its worker. buildEnd releases it only from
        // the emit hook, which a production build failing doesn't reach, so
        // each compiler a process ran, as a test runner's, held its own
        bundler.hooks.shutdown?.tap("arktype", restart);
        // a persistent cache keeps what other options or code precompiled, so
        // they version it
        const { cache } = bundler.options;
        if (cache && typeof cache === "object") {
            const version = `arktype ${fingerprintOfCode()} ${JSON.stringify(set)}`;
            cache.version = cache.version ? `${cache.version} ${version}` : version;
        }
        // a production build reads its modules once it has built them as they
        // are, then writes those its validators need written, as only then can it
        // know what a generated entry or a plugin's import reads. A child
        // compilation's modules run apart from them, and are written whole, as
        // finishMake runs for its compiler with no read kept for it.
        //
        // It rebuilds them as make finishes rather than in finishModules, as
        // Rspack 2.3.3 and later refuse a rebuild anywhere else: by finishModules
        // they've recorded the graph its incremental builds start from. webpack
        // builds them the same either way, as nothing reads them in between.
        // Last, after what adds modules as make finishes, e.g. webpack's HTML
        // entries and shared modules
        bundler.hooks.finishMake?.tapPromise({ name: "arktype", stage: 1000 }, async (compilation) => {
            const read = builtReads.get(compilation);
            if (read)
                await answerBuilt(bundler, compilation, read);
        });
        bundler.hooks.thisCompilation.tap("arktype", compilation => {
            if (!prunesIn(!!environment?.production))
                return;
            const read = {
                loaded: new Map(),
                mappings: new Map(),
                written: []
            };
            builtReads.set(compilation, read);
            compilation.hooks.seal.tap("arktype", () => {
                const unbuilt = unbuiltReadOf(compilation, read.written);
                if (unbuilt) {
                    compilation.errors.push(new bundler.webpack.WebpackError(writeUnbuiltReadMessage(printablePathOf(realCwd(), unbuilt[0]), unbuilt[1])));
                }
                if (!read.program)
                    return;
                const late = unreadBuiltOf(read.program, builtEntriesOf(compilation, read, isTransformedId), { isTransformed: isTransformedId });
                if (!late)
                    return;
                compilation.errors.push(new bundler.webpack.WebpackError(writeUnseenMessage(`a plugin built ${printablePathOf(realCwd(), late)} once it had read them`)));
            });
        });
        // webpack and Rspack decide externals, e.g. Next's, before resolving
        bundler.hooks.compilation.tap("arktype", compilation => compilation.hooks.finishModules.tap("arktype", () => {
            // as they end, once a production build wrote them
            const modules = compilation.modules;
            const problem = foldedHelpersById.size &&
                unfoldedCallProblemOf(foldedHelpersById, bundlerImportsOf(modules, compilation.moduleGraph), isTransformedId, realCwd());
            if (problem)
                compilation.errors.push(new bundler.webpack.WebpackError(problem));
            // as each importer sees it, where a package manager doesn't hoist it
            const requests = new Map();
            for (const module of modules) {
                if (module instanceof bundler.webpack.ExternalModule) {
                    requests.set(module.userRequest, compilation.moduleGraph.getIssuer(module)?.context ?? bundler.context);
                }
            }
            try {
                checkExternal(specifier => requests.has(specifier) &&
                    (externalizableSpecifiers.includes(specifier) ||
                        externalModulesLoadingArktype(specifier, requests.get(specifier)).length > 0), specifier => dependsOnNext(bundler.context) ?
                    writeNextExternalMessage(specifier, true)
                    : writeExternalizedMessage(specifier, "externals"), message => compilation.warnings.push(new bundler.webpack.WebpackError(message)), [...externalizableSpecifiers, ...requests.keys()]);
            }
            catch (e) {
                compilation.errors.push(new bundler.webpack.WebpackError(e.message));
            }
        }));
    };
    // each compiler Rspack or Rsbuild creates, e.g. one for each environment
    const applyRspack = (compiler) => {
        setRoot(compiler.context);
        keepCompiler(compiler);
        setEnvironment(environmentOf(compiler));
    };
    const loadModule = (id) => {
        if (id in modules)
            return modules[id];
        const dir = storeDirOf();
        if (!dir)
            return throwBuildError(writeUnwrittenModuleMessage(id.slice(1)));
        let stored;
        try {
            stored = JSON.parse(readFileSync(join(dir, storedNameOf(id)), "utf8"));
        }
        catch {
            return throwBuildError(writeUncachedModuleMessage(id.slice(1), dir));
        }
        importersById[id] = stored[0];
        return (modules[id] = stored[1]);
    };
    // a pruned build's issue features, once its scan has read every validator
    const issueFeaturesOf = async (context) => {
        const built = builtReadOf(context);
        if (built)
            return built.issues;
        const build = buildOf(context);
        const pending = pendingScans.get(build);
        return (pending ? await pending.scanned : scansByBuild.get(build))?.issues;
    };
    // the constants' module, or a runtime module with each read of one written
    // as what it is, so the bundle needs no minifier to fold them
    const loadIssueFeatures = async (context, id) => {
        const issues = await issueFeaturesOf(context);
        if (!issues)
            return;
        if (issueFeaturesFile.test(id))
            return writeIssueFeatures(issues);
        const file = id.split("?")[0];
        const code = readFile(file);
        return code === undefined ? undefined : (writeIssueFeaturesInto(file, code, issues));
    };
    // Vite's transforming plugins ahead of this one, which a new config module names
    let transformersAhead = [];
    // each plugin whose transform runs after this one's, which a read one adds names
    let transformersAfter = [];
    // a read a transform after this one's adds, or a module one built so that
    // none can be told
    const writeLaterTransformMessage = ({ id, read, commonJs, members }) => {
        const module = id && printablePathOf(realCwd(), id);
        const call = `precompile.${meta.framework}()`;
        const ahead = meta.framework === "vite" ?
            (it) => `Give ${it} enforce: "pre" and list ${it} ahead of ${call}`
            : (it) => `List ${it} ahead of ${call}`;
        return (read === undefined ?
            writeLaterTransformRewroteMessage(module, transformersAfter, ahead)
            : commonJs && module ?
                writeLaterTransformCommonJsMessage(module, transformersAfter)
                : writeLaterTransformReadMessage(module, read, transformersAfter, members));
    };
    const namingTransformers = (diagnostics) => transformersAhead.length ?
        {
            warnings: diagnostics.warnings,
            errors: diagnostics.errors.map(error => error
                .split(conflictingPluginPhrase)
                .join(writeConflictingPlugins(transformersAhead)))
        }
        : diagnostics;
    // what may throw at runtime fails unless allowUnsafe is set
    const reportUnsafe = (problem, diagnostics, { offersAllowUnsafe = true } = {}) => {
        if (!problem)
            return;
        if (opts?.allowUnsafe)
            return void diagnostics.warnings.push(problem);
        diagnostics.errors.push(offersAllowUnsafe ? withAllowUnsafe(problem) : problem);
    };
    const reportedPrecompiled = new Set();
    // a package this plugin precompiles imports the runtime as it transforms
    // it, inline
    const precompiledProblemOf = (id, importer) => {
        if (isTransformedId(fileOf(importer)))
            return;
        const name = precompiledDependencyOf(id, importer);
        if (!name || reportedPrecompiled.has(name))
            return;
        reportedPrecompiled.add(name);
        return writePrecompiledDependencyMessage(name);
    };
    const reportedUntransformed = new Set();
    // files esbuild loaded through this plugin, rather than another ahead of it
    const loadedFiles = new Set();
    // e.g. a Svelte component's script, whose Types the build never sees
    const untransformedProblemOf = (id, importer, 
    // esbuild's, whose other namespaces hold modules with no file
    namespace = "file") => {
        const file = importer.split("?")[0];
        if (!resolvesToRuntime(id, opts) || reportedUntransformed.has(file))
            return;
        const cwd = realCwd();
        const problem = namespace !== "file" || !isAbsolute(file) ?
            writeFilelessImportMessage(importer, id)
            : dependencyOf(file) ? undefined
                : (!transformedFilter.include.test(importer) &&
                    !transformedFilter.include.test(file)) ?
                    writeUntransformedImportMessage(file, id, cwd)
                    : meta.framework === "esbuild" && !loadedFiles.has(file) ?
                        writeLoadedFirstMessage(file, id, cwd)
                        : undefined;
        if (problem)
            reportedUntransformed.add(file);
        return problem;
    };
    const foldedHelpersById = new Map();
    // what a webpack or Rspack compilation read of the modules it built, which
    // its loaders run again to write
    const builtReads = new WeakMap();
    const builtReadOf = (context) => {
        const { compilation } = context.getNativeBuildContext?.() ?? {};
        return compilation && builtReads.get(compilation);
    };
    // what a pruned build's modules import is written for its program, as they
    // are, so the bundler keeps none of it for the next build
    const leaveUncached = (native) => {
        if (native?.compilation && builtReads.has(native.compilation))
            native.loaderContext?.cacheable(false);
    };
    const answerBuilt = async (bundler, compilation, read) => {
        const warn = (warning) => compilation.warnings.push(new bundler.webpack.WebpackError(warning));
        const resolve = compilerResolveOf(bundler);
        const asBuilt = definedProblemOf(bundler) ??
            programAsBuilt(`${++scans}`, builtEntriesOf(compilation, read, isTransformedId), { isTransformed: isTransformedId, cwd: realCwd() });
        const [program, built] = typeof asBuilt === "string" ?
            [asBuilt, {}]
            : withoutBuilt(asBuilt);
        let usage = typeof program === "string" ?
            writeUnprunedMessage(program)
            : await scanChoosing(resolve, program).catch(unreadMessageOf);
        let scanned = (typeof program !== "string" &&
            typeof usage !== "string" &&
            usage.written) ?
            program
            : undefined;
        read.answering = true;
        // a module it leaves as it is needn't build again, which only a read shows
        let rewritten;
        if (scanned) {
            try {
                rewritten = new Set(await rewrittenIn(scanned, compilation, resolve));
            }
            catch (e) {
                // as where the scan ran out: the thread starts again, holding no
                // program, and each module is built again whole
                if (!isOutOfMemory(e))
                    throw e;
                usage = unreadMessageOf(e);
                scanned = undefined;
            }
        }
        if (typeof usage === "string")
            warn(usage);
        else {
            for (const warning of warningsOf(usage))
                warn(warning);
            if (scanned)
                read.issues = usage.issues;
        }
        read.program = scanned;
        const modules = [...compilation.modules];
        const written = modules.filter(({ resource }) => {
            if (!resource)
                return false;
            const file = fileOfResource(resource);
            return (issueFeaturesFile.test(file) ||
                // built again whatever it read, as a cache may hold each written
                // for a program that was pruned and is no longer
                readsIssueFeatures(file) ||
                (rewritten ? rewritten.has(file) : isTransformedId(file)));
        });
        // Rspack builds what it's asked for itself, and gives another module to
        // one that's read once rebuilt
        if (meta.framework === "webpack") {
            read.written = written;
            askAgainOf(compilation, written);
        }
        await new Promise((resolve, reject) => {
            // Rspack answers modules rebuilt together at once, in one call after
            // another. Before 2.3.3 it answers them by position, leaving out each
            // that fails, so a callback may never run. Since, it answers one that
            // left the graph, as its rebuilt importer no longer reaches it or
            // failed to build, with an error. So there, the first answer means
            // every module's done, and they failed only where each did, as
            // Rspack fails a whole rebuild: what one module's build refused is
            // the compilation's own error. One nothing changed for, which can't
            // fail, means there is an answer
            const answersAtOnce = meta.framework !== "webpack";
            let pending = written.length;
            let failed;
            let rebuilt = false;
            const answered = (error) => {
                if (!answersAtOnce) {
                    if (error)
                        reject(error);
                    else if (!--pending)
                        resolve();
                    return;
                }
                if (!failed && !rebuilt)
                    queueMicrotask(() => (rebuilt ? resolve() : reject(failed)));
                if (error)
                    failed ??= error;
                else
                    rebuilt = true;
            };
            if (!pending)
                return resolve();
            for (const module of written)
                compilation.rebuildModule(module, answered);
            if (!answersAtOnce)
                return;
            const unchanged = modules.find(module => module.resource && !written.includes(module));
            if (unchanged)
                compilation.rebuildModule(unchanged, answered);
        });
        // what the loaders after it built of each module from what reached it,
        // read once it wrote the program, as one may add a read it left out
        if (!scanned ||
            typeof usage === "string" ||
            !usage.verifies ||
            !Object.keys(built).length)
            return;
        const unseen = (await requestResolving(resolve, "unseenBuilt", {
            ...scanned,
            modules: flatMorph(scanned.modules, (id, module) => [
                id,
                built[id] === undefined ? module : { ...module, built: built[id] }
            ])
        }));
        if (!unseen)
            return;
        const module = unseen.id === undefined ?
            undefined
            : modules.find(({ resource }) => resource && fileOfResource(resource) === unseen.id);
        const path = unseen.id && printablePathOf(realCwd(), unseen.id);
        const loaders = module ? loadersAfterPluginOf(module, realCwd()) : [];
        compilation.errors.push(new bundler.webpack.WebpackError(unseen.commonJs && path ?
            writeLaterLoaderCommonJsMessage(path, loaders)
            : writeLaterLoaderReadMessage(path, unseen.read, loaders)));
    };
    const rewrittenIn = async ({ key, modules }, compilation, resolve) => (await Promise.all(Object.keys(modules).map(async (id) => {
        compilation.fileDependencies.add(id);
        const { source, transformed, mappings } = modules[id];
        if (!transformed)
            return [];
        const written = await transform(source, id, mappings, key, resolve);
        if (!written)
            return [];
        for (const dependency of written.dependencies)
            compilation.fileDependencies.add(dependency);
        return (written.code !== undefined ||
            written.errors.length ||
            written.warnings.length) ?
            id
            : [];
    }))).flat();
    const isTransformedId = (id) => transformedFilter.include.test(id) && !transformedFilter.exclude.test(id);
    // keeps the modules a transformed one writes, for its importers to load
    const transform = async (code, id, mappings, program, resolve) => {
        const transformed = (await requestResolving(resolve, "transform", code, fileOf(id), mappings, program));
        if (!transformed)
            return;
        if (transformed.foldedHelpers.length)
            foldedHelpersById.set(fileOf(id), transformed.foldedHelpers);
        else
            foldedHelpersById.delete(fileOf(id));
        for (const specifier in transformed.modules) {
            const virtualId = virtual + specifier;
            // one may be named for what it does, as `invalid` is, which another
            // build's program writes otherwise, as its errors tier decides
            if (modules[virtualId] === transformed.modules[specifier])
                continue;
            modules[virtualId] = transformed.modules[specifier];
            importersById[virtualId] = id;
            const dir = storeDirOf();
            if (dir) {
                writeFileSync(join(dir, storedNameOf(virtualId)), JSON.stringify([id, modules[virtualId]]));
            }
        }
        return transformed;
    };
    // each Rollup, Rolldown or Vite build's scan, by its Vite environment
    const scansByBuild = new WeakMap();
    // begun as the plugin transforms a module, as only then can it load what another plugin writes
    const pendingScans = new WeakMap();
    // each module a pruned build holds that the plugin doesn't transform, as
    // the plugins ahead built it
    const othersByBuild = new WeakMap();
    const warnedOfScans = new Set();
    let esbuildScan;
    // a module the scan didn't write would read a copy of a unit declared in one function
    const copiedProblemOf = (context, id, importer) => {
        const scan = meta.framework === "esbuild" ?
            esbuildScan
            : scansByBuild.get(buildOf(context));
        if (!scan?.replaced.has(id) || importer.startsWith(`${virtual}~arktype/`))
            return;
        const file = fileOf(importer);
        if (scan.loaded.get(file) === scan.scanned.modules[file]?.source)
            return;
        return writeUnscannedFlatMessage(printablePathOf(realCwd(), file));
    };
    const rollupBuild = {};
    const buildOf = (context) => context.environment ?? rollupBuild;
    let isServing = false;
    // a Vite app's environments share the declarations of the app's build
    const declarationsByApp = new WeakMap();
    let app;
    const declare = (environment) => {
        const key = environment && app?.environments[environment.name] === environment ?
            app
            : undefined;
        const cached = key && declarationsByApp.get(key);
        if (cached)
            return cached;
        const declarations = emitDeclarations({
            cwd: opts?.cwd,
            tsconfig: opts?.tsconfig,
            checker: opts?.checker
        });
        // no build context to warn with, and type errors don't fail a bundle
        if (declarations.diagnostics)
            console.warn(declarations.diagnostics);
        if (key)
            declarationsByApp.set(key, declarations);
        return declarations;
    };
    // what Vite or Rolldown write of their own, past each plugin's transform
    let definedByBundler;
    // once, though each of an app's environments may find it
    const warnOnce = (context, warning) => {
        if (warnedOfScans.has(warning))
            return;
        warnedOfScans.add(warning);
        context.warn(warning);
    };
    // a production build reads the bundle from the first module it transforms
    function rollupBuildStart(options) {
        startBuild.call(this);
        transformersAfter = laterTransformersOf(options.plugins ?? []);
        // as ark.json may be written later
        for (const path of settingsPathsOf(settingsRead?.cwd ?? process.cwd()))
            this.addWatchFile(path);
        const build = buildOf(this);
        scansByBuild.delete(build);
        pendingScans.delete(build);
        othersByBuild.delete(build);
        if (isServing || !prunesIn(!!environment?.production))
            return;
        const unread = unreadDefineOf(definedByBundler);
        if (unread)
            return warnOnce(this, writeUnprunedMessage(unread));
        othersByBuild.set(build, new Map());
        pendingScans.set(build, {
            inputs: Object.values(options.input),
            arrivals: new Map(),
            mappings: new Map()
        });
    }
    const scanOf = (context, file, code, mappings) => {
        const build = buildOf(context);
        const pending = pendingScans.get(build);
        if (!pending)
            return scansByBuild.get(build);
        arrive(pending, file, code);
        if (mappings)
            pending.mappings.set(file, mappings);
        pending.scanned ??= rollupScanOf(context, `${++scans}`, pending.inputs, id => transformedFilter.include.test(id) &&
            !transformedFilter.exclude.test(id), id => arrivalOf(pending, id), id => pending.mappings.get(id), scanned => scanChoosing(bundlerResolveOf(context, isTransformedId), scanned), realCwd())
            .catch((e) => ({
            warnings: [unreadMessageOf(e)]
        }))
            .then(scan => {
            pending.warnings = scan.warnings;
            if (scan.read)
                scansByBuild.set(build, scan.read);
            return scan.read;
        });
        return pending.scanned;
    };
    // a module Rollup's watch mode kept was written for an earlier bundle
    const shouldTransformCachedModule = ({ id }) => rewritesCached ||
        (prunesIn(!!environment?.production) &&
            transformedFilter.include.test(id) &&
            !transformedFilter.exclude.test(id));
    // what another plugin writes, like a compiled Svelte component, is read once it's written
    const unwrittenChecker = {
        name: checkerName,
        enforce: "post",
        transform: {
            // after each other plugin's, but before Vite's dev server writes each import as a URL
            ...(meta.framework !== "vite" && { order: "post" }),
            filter: {
                id: {
                    // Rspack has no id for what a loader generates
                    include: /./,
                    exclude: [/^\0/, /[/\\]node_modules[/\\]/]
                },
                code: /\bimport\b/
            },
            async handler(code, id) {
                const isOwn = transformedFilter.include.test(id) &&
                    !transformedFilter.exclude.test(id);
                // webpack and Rspack say what they built, and a query there may
                // name a script
                const built = this.getNativeBuildContext?.()?.loaderContext?._module;
                const isInert = built ? !isScriptModule(built) : isAsset(id);
                // read once the bundle is built, against what its scan wrote
                if (!isOwn && !isInert)
                    othersByBuild.get(buildOf(this))?.set(fileOf(id), code);
                if (!isStandalone || opts?.shadow || isOwn || isInert)
                    return;
                const map = this.getCombinedSourcemap?.();
                reportDiagnostics((await requestResolving(bundlerResolveOf(this, isTransformedId), "checkUnwritten", code, fileOf(id), map?.mappings)), warning => this.warn(warning), throwBuildError);
            }
        }
    };
    // Vitest's, which Vite's Plugin type declares only where Vitest is installed
    const vitestHooks = {
        // precompiled code depends on other files, and an inlined runtime
        // module on the variant the options chose
        configureVitest: (context) => (context.defineCacheKeyGenerator ??
            context.experimental_defineCacheKeyGenerator)?.(({ id }) => (transformedFilter.include.test(id) &&
            !transformedFilter.exclude.test(id)) ?
            false
            : variant)
    };
    const esbuildResolverOf = (build) => async (specifier, importer) => {
        if (ownSpecifier.test(specifier))
            return;
        const resolved = await build.resolve(specifier, {
            importer,
            namespace: "file",
            resolveDir: dirname(importer),
            kind: "import-statement"
        });
        return (resolved.errors.length ||
            resolved.external ||
            resolved.namespace !== "file") ?
            undefined
            : resolved.path;
    };
    // a problem fails the build, removing what it wrote
    const rejectEsbuild = (build, cwd, metafile, problem) => {
        if (build.initialOptions.write !== false) {
            for (const path in metafile.outputs)
                rmSync(resolve(cwd, path), { force: true });
        }
        return { errors: [{ text: problem }] };
    };
    // a standalone bundle's externals, and the calls its folded helpers left,
    // checked once it's written
    const checkEsbuildBundle = (build, cwd) => {
        build.initialOptions.metafile = true;
        build.onEnd(async (result) => {
            if (!result.metafile || result.errors.length)
                return;
            const warnings = [];
            try {
                await checkBundledExternals(esbuildBundleOf(result.metafile, cwd), warning => warnings.push({ text: warning }));
            }
            catch (e) {
                return rejectEsbuild(build, cwd, result.metafile, e.message);
            }
            const problem = foldedHelpersById.size &&
                unfoldedCallProblemOf(foldedHelpersById, esbuildImportsOf(result.metafile, cwd), isTransformedId, realCwd());
            // it wrote calls that throw at runtime
            if (problem)
                return rejectEsbuild(build, cwd, result.metafile, problem);
            return { warnings };
        });
    };
    // the scan's facts hold only while the bundle is what it read
    const scanEsbuildBundle = (build, program, scan, esbuildResolve, cwd) => {
        build.initialOptions.metafile = true;
        build.onStart(async () => {
            scan.scanned = undefined;
            scan.verifies = false;
            esbuildScan = undefined;
            scan.loaded.clear();
            const result = await esbuildScanOf(build, program, path => transformedFilter.include.test(path) &&
                !transformedFilter.exclude.test(path), scanned => scanChoosing(esbuildResolve, scanned), realCwd()).catch((e) => ({
                warnings: [unreadMessageOf(e)]
            }));
            const warnings = (result.warnings ?? []).map(text => ({ text }));
            if (!result.read)
                return { warnings };
            const [scanned, usage] = result.read;
            scan.scanned = scanned;
            scan.verifies = usage.verifies;
            scan.holders = new Set(usage.holders);
            esbuildScan = {
                scanned,
                verifies: scan.verifies,
                loaded: scan.loaded,
                written: new Map(),
                replaced: new Set(usage.replaced),
                holders: scan.holders,
                issues: usage.issues
            };
            return { warnings };
        });
        build.onEnd(async (result) => {
            // stored once the build ends, before it returns
            await request("ended").catch(() => undefined);
            if (!scan.scanned ||
                (!scan.verifies && !esbuildScan?.replaced.size) ||
                !result.metafile ||
                result.errors.length)
                return;
            const problem = unseenProblemOf(scan.scanned, esbuildImportsOf(result.metafile, cwd, scan.scanned), scan.loaded, scan.holders, realCwd());
            // what it wrote may lack what a module it couldn't see reads
            if (problem)
                return rejectEsbuild(build, cwd, result.metafile, problem);
        });
    };
    // each module watches what it read, which esbuild takes only from onLoad
    const loadEsbuildModules = (build, scan, esbuildResolve) => {
        build.onLoad({ filter: issueFeaturesFile }, () => {
            const issues = esbuildScan?.issues;
            if (issues)
                return { contents: writeIssueFeatures(issues), loader: "js" };
        });
        build.onLoad({ filter: esbuildTransformed }, async (args) => {
            if (args.namespace !== "file")
                return;
            const isTransformed = transformedFilter.include.test(args.path) &&
                !transformedFilter.exclude.test(args.path);
            if (!isTransformed && !scan.scanned)
                return;
            if (isTransformed)
                loadedFiles.add(args.path);
            const code = readFileSync(args.path, "utf8");
            if (scan.scanned)
                addLoaded(scan.loaded, fileOf(args.path), code);
            if (!isTransformed)
                return;
            const transformed = await transform(code, args.path, undefined, scan.scanned?.key, esbuildResolve);
            if (!transformed?.code && !transformed?.errors.length)
                return;
            return {
                contents: appendSourceMap(transformed.code ?? code, transformed.map),
                loader: build.initialOptions.loader?.[extname(args.path)] ??
                    esbuildLoaderOf(args.path),
                watchFiles: transformed.dependencies.filter(dependency => dependency !== args.path),
                // together, as other hosts throw them
                errors: transformed.errors.length ?
                    [{ text: transformed.errors.join("\n") }]
                    : [],
                warnings: transformed.warnings.map(text => ({ text }))
            };
        });
        // a runtime module reading an issue feature, with each read written as
        // what it is, as other bundlers load it. esbuild inlines a constant
        // another module declares only as it prints, once it has decided what
        // the bundle holds: what a branch it folds there names is kept, and a
        // statement testing one is left behind as `!1`. Registered last, so the
        // load above has read the module as its file has it
        build.onLoad({ filter: issueFeatureReader }, args => {
            const issues = esbuildScan?.issues;
            if (!issues || args.namespace !== "file")
                return;
            const written = writeIssueFeaturesInto(args.path, readFileSync(args.path, "utf8"), issues);
            if (written !== undefined) {
                return {
                    contents: written,
                    loader: build.initialOptions.loader?.[extname(args.path)] ??
                        esbuildLoaderOf(args.path)
                };
            }
        });
    };
    const resolveEsbuildVariant = (build, buildVariant) => {
        build.onResolve({ filter: schemaSpecifier }, args => {
            if (args.pluginData === esbuildResolution)
                return;
            const specifier = variantSpecifierOf(args.path, buildVariant);
            return specifier ?
                build.resolve(specifier, {
                    kind: args.kind,
                    importer: args.importer,
                    resolveDir: args.resolveDir,
                    pluginData: esbuildResolution
                })
                : {
                    errors: [
                        {
                            text: writeVariantImportMessage(fileOf(args.importer), args.path, buildVariant)
                        }
                    ]
                };
        });
    };
    const resolveEsbuildRuntime = (build) => {
        // esbuild loads stdin as written, which the runtime runs only where it defines no Type
        const stdinProblemOf = async (specifier) => {
            if (!resolvesToRuntime(specifier, opts))
                return;
            const stdin = stdinEntryOf(build.initialOptions);
            const transformed = (await request("transform", stdin.source, stdin.id));
            if (transformed?.code || transformed?.errors.length)
                return untransformedProblemOf(specifier, "<stdin>", "");
        };
        build.onResolve({
            filter: isStandalone ?
                specifiersOf(...runtimeSpecifiers, "arktype/runtime", "arktype/internal")
                : specifiersOf("arktype/runtime", ...internalSpecifiers)
        }, async (args) => {
            if (args.pluginData === esbuildResolution)
                return;
            const isRuntime = runtimeSpecifiers.includes(args.path);
            const result = await build.resolve((!isRuntime ||
                !resolvesToRuntime(args.path, opts) ||
                readsNodes(args.importer)) ?
                args.path
                : runsOnArktype(args.importer, opts?.dependencies) ?
                    islandDependencySpecifier
                    : "arktype/runtime", {
                kind: args.kind,
                importer: args.importer,
                // a virtual module has no directory of its own
                resolveDir: args.importer in importersById ?
                    dirname(importersById[args.importer])
                    : args.resolveDir,
                pluginData: esbuildResolution
            });
            const { errors, warnings } = isRuntime ? await readDependency(args.importer) : noDiagnostics();
            reportUnsafe(precompiledProblemOf(args.path, args.importer), {
                errors,
                warnings
            });
            if (isRuntime) {
                reportUnsafe(isStdinOf(build.initialOptions, args) ?
                    await stdinProblemOf(args.path)
                    : untransformedProblemOf(args.path, args.importer, 
                    // as a plugin's build.resolve may name none for a file
                    args.namespace || "file"), { errors, warnings }, { offersAllowUnsafe: false });
            }
            return {
                ...result,
                errors: [...result.errors, ...errors.map(text => ({ text }))],
                warnings: [...result.warnings, ...warnings.map(text => ({ text }))]
            };
        });
    };
    // esbuild loads each module natively, as unplugin's adapter returns every
    // watched file from each hook
    const transformHook = meta.framework === "esbuild" ?
        undefined
        : {
            filter: { id: transformedFilter },
            async handler(code, id) {
                const file = fileOf(id);
                // a plugin ahead may have transpiled it, as Rollup's
                // TypeScript plugin does, so its lines are read through
                // their map
                const map = code === host.readFile(file) ?
                    undefined
                    : (this.getCombinedSourcemap?.() ??
                        this.getNativeBuildContext?.()?.inputSourceMap);
                const built = builtReadOf(this);
                const { loaderContext } = this.getNativeBuildContext?.() ?? {};
                // some of its file's re-exports, which a program is read
                // whole without: it's read as its file
                if (built &&
                    loaderContext?._module &&
                    isBarrelModule(loaderContext._module))
                    return;
                if (built && !built.answering) {
                    addLoaded(built.loaded, file, code);
                    if (map)
                        built.mappings.set(file, map.mappings);
                    // one the bundler keeps is read from its file
                    if (code !== host.readFile(file))
                        loaderContext?.cacheable(false);
                    return;
                }
                const scan = built ? undefined : (await scanOf(this, file, code, map?.mappings));
                if (scan)
                    addLoaded(scan.loaded, file, code);
                const transformed = await transform(code, id, map?.mappings, built ? built.program?.key : scan?.scanned.key, bundlerResolveOf(this, isTransformedId));
                if (!transformed)
                    return;
                // read again as the transforms after this one built it
                if (scan && transformed.code && transformed.map) {
                    scan.written.set(file, {
                        code: transformed.code,
                        mappings: transformed.map.mappings
                    });
                }
                // what it's written as may change with any module of the
                // program, and its imports with it, so the bundler keeps it as
                // it is, which the next build reads
                if (built && transformed.code !== undefined)
                    loaderContext?.cacheable(false);
                for (const dependency of transformed.dependencies) {
                    if (dependency === file)
                        continue;
                    this.addWatchFile(dependency);
                    (dependentsByFile[dependency] ??= new Set()).add(id);
                }
                reportDiagnostics(namingTransformers(transformed), warning => this.warn(warning), throwBuildError);
                return (transformed.code && {
                    code: transformed.code,
                    map: transformed.map
                });
            }
        };
    const plugin = {
        name: pluginName,
        enforce: "pre",
        resolveId: {
            filter: {
                id: meta.framework === "rollup" || meta.framework === "rolldown" ?
                    new RegExp(`${ownSpecifier.source}|${relativeSpecifier.source}`)
                    : ownSpecifier
            },
            async handler(id, importer) {
                // the plugin resolves a standalone build's arktype in esbuild's own namespace
                if (meta.framework === "esbuild" && isStandalone && id === "arktype")
                    return;
                // webpack awaits this unguarded, so it reports an error rather than crash
                const refuse = (message) => {
                    if (meta.framework !== "webpack")
                        throwBuildError(message);
                    this.error(message);
                };
                if (id.startsWith("~arktype/")) {
                    // webpack loads ~arktype/* through the `arktype:` scheme in
                    // normalModuleFactory.hooks.beforeResolve; returning a virtual id
                    // here lets direct resolverFactory callers (like Next.js's
                    // TraceEntryPointsPlugin) create in-memory `_virtual_` VFS entries
                    // that miss depModMap and leak into `.nft.json` build traces
                    if (meta.framework === "webpack")
                        return;
                    const problem = importer && copiedProblemOf(this, id, importer);
                    return problem ? refuse(problem) : virtual + id;
                }
                if (!importer)
                    return;
                if (relativeSpecifier.test(id)) {
                    return resolvedFiles.has(importer) ?
                        resolveFile(id, importer)
                        : undefined;
                }
                // a virtual module resolves from the module it was written for
                if (importer.startsWith(`${virtual}~arktype/`))
                    return resolveFile(id, importersById[importer]);
                if (importer.startsWith(moduleScheme))
                    return resolveFile(id, importersById[idOfResource(importer)]);
                // resolved as arktype is in shadow mode, below
                if (id === shadowSpecifier)
                    return opts?.shadow ? resolveFile(id, importer) : undefined;
                if (variant && schemaSpecifier.test(id)) {
                    const specifier = variantSpecifierOf(id, variant);
                    return specifier ?
                        resolveFile(specifier, importer)
                        : refuse(writeVariantImportMessage(fileOf(importer), id, variant));
                }
                const isRuntime = runtimeSpecifiers.includes(id);
                const diagnostics = isRuntime ? await readDependency(importer) : noDiagnostics();
                reportUnsafe(precompiledProblemOf(id, importer), diagnostics);
                // a Type it defines would throw, so the fix is moving it, not allowUnsafe
                if (isRuntime) {
                    reportUnsafe(untransformedProblemOf(id, importer), diagnostics, {
                        offersAllowUnsafe: false
                    });
                }
                for (const warning of diagnostics.warnings)
                    this.warn(warning);
                if (diagnostics.errors.length)
                    return refuse(diagnostics.errors.join("\n"));
                if (isRuntime && resolvesToRuntime(id, opts) && !readsNodes(importer)) {
                    return resolveFile(runsOnArktype(importer, opts?.dependencies) ?
                        islandDependencySpecifier
                        : "arktype/runtime", importer);
                }
                // a bundler can write another path to the same file, like
                // Vite's 8.3 name on Windows, loading a second arktype
                if (isRuntime && opts?.shadow)
                    return resolveFile(id, importer);
                // as a module's import of arktype resolves, so one a precompiled dependency writes inline loads the same runtime
                if ((id === "arktype/runtime" || id === "arktype/schema/runtime") &&
                    isStandalone)
                    return resolveFile(id, importer);
            }
        },
        load: {
            filter: {
                id: [
                    virtual ? /^\0~arktype\// : /^~arktype\//,
                    // written by a pruned build's read of its modules, which
                    // esbuild loads itself; Farm fails a load answering nothing
                    ...((meta.framework in pruningFrameworks && meta.framework !== "esbuild") ?
                        [issueFeaturesFile, issueFeatureReader]
                        : [])
                ]
            },
            // a virtual module loads synchronously, as webpack's cache reads it
            handler(id) {
                if (!id.startsWith(`${virtual}~arktype/`))
                    return loadIssueFeatures(this, id);
                leaveUncached(this.getNativeBuildContext?.());
                return loadModule(id);
            }
        },
        transform: transformHook,
        vite: {
            buildStart: rollupBuildStart,
            shouldTransformCachedModule,
            buildApp: async (builder) => {
                app = builder;
            },
            // a closed dev server releases its worker, as one restarting for a
            // changed config starts with a new plugin; a build's buildEnd does
            closeBundle: () => {
                if (isServing)
                    restart();
            },
            configureServer: devServer => {
                server = devServer;
                // Vite calls hotUpdate only with HMR enabled; Vitest and servers with
                // hmr: false only soft-invalidate importers, keeping stale precompiled code
                const invalidateIn = (moduleGraph, dependents) => {
                    for (const id of dependents) {
                        const mod = moduleGraph.getModuleById(id);
                        if (mod)
                            moduleGraph.invalidateModule(mod);
                    }
                };
                const invalidateDependents = (file) => {
                    const dependents = dependentsByFile[fileOf(file)] ??
                        dependentsByFile[join(fileOf(dirname(file)), basename(file))];
                    if (!dependents?.size)
                        return;
                    if (devServer.environments) {
                        for (const environment of Object.values(devServer.environments))
                            invalidateIn(environment.moduleGraph, dependents);
                    }
                    else
                        invalidateIn(devServer.moduleGraph, dependents);
                };
                devServer.watcher.on("change", invalidateDependents);
                devServer.watcher.on("add", invalidateDependents);
                devServer.watcher.on("unlink", invalidateDependents);
            },
            // Vite and Vitest otherwise leave dependencies to Node or prebundling
            config: config => {
                setRoot(resolve(config.root ?? process.cwd()));
                return inlined.length ?
                    {
                        optimizeDeps: { exclude: packages },
                        ssr: { noExternal: inlined },
                        test: { server: { deps: { inline: inlined } } }
                    }
                    : undefined;
            },
            // e.g. Astro's prerender, a server environment other than ssr
            configEnvironment: () => inlined.length ? { resolve: { noExternal: inlined } } : undefined,
            ...vitestHooks,
            options: checkInputExternal,
            // Vite retransforms a changed module's importers only where they
            // don't import it, but validators read what imports define
            hotUpdate({ file, modules }) {
                const { moduleGraph } = this.environment;
                const dependents = [...(dependentsByFile[fileOf(file)] ?? [])].flatMap(id => moduleGraph.getModuleById(id) ?? []);
                return dependents.length ?
                    [...new Set([...modules, ...dependents])]
                    : undefined;
            },
            // a factory checks its helpers against what Vitest's mocks replace
            configResolved: config => {
                // a value other than a string is written as JSON
                definedByBundler = flatMorph(config.define ?? {}, (key, value) => typeof value === "string" ? [key, value] : []);
                const own = config.plugins.findIndex(({ name }) => name === pluginName);
                if (config.plugins.findIndex(({ name }) => name === tanstackSplitter) >
                    own)
                    throwError(writeAheadOfSplitterMessage("tanstackRouter()"));
                isServing = config.command === "serve";
                transformersAhead = config.plugins
                    .slice(0, own)
                    .filter(plugin => plugin.transform && !isVitesOwn(plugin.name))
                    .map(plugin => plugin.name);
                const testing = !!process.env.VITEST && config.mode === "test";
                resolveIn(!config.isProduction);
                for (const [name, environment] of Object.entries(config.environments ?? { ssr: { resolve: config.ssr } })) {
                    const external = environment.resolve?.external;
                    checkExternal(specifier => Array.isArray(external) &&
                        external.includes(packageNameOf(specifier)), specifier => writeExternalizedMessage(specifier, name === "ssr" ? "ssr.external" : (`environments.${name}.resolve.external`)), message => config.logger.warn(message));
                }
                setEnvironment({
                    production: config.command === "build" && !testing,
                    testing,
                    serving: isServing,
                    // a build of each environment at once shares the plugin
                    browser: config.builder ? undefined : !config.build.ssr
                });
            }
        },
        // loading the precompiler overlaps the bundler's own startup
        buildStart: startBuild,
        // a build that won't rerun releases its worker
        async buildEnd(error) {
            rewritesCached = false;
            const native = this.getNativeBuildContext?.();
            const isWatching = native && "compiler" in native ?
                native.compiler.watchMode
                : this.meta?.watchMode;
            try {
                if (!error && !isServing && "getModuleIds" in this) {
                    await checkBundledExternals(rollupBundleOf(this), undefined, noExternalOptionOf(this.environment));
                }
                if (!error &&
                    !isServing &&
                    foldedHelpersById.size &&
                    "getModuleIds" in this) {
                    const problem = unfoldedCallProblemOf(foldedHelpersById, rollupImportsOf(this, id => id), isTransformedId, realCwd());
                    if (problem)
                        throwBuildError(problem);
                }
                for (const warning of pendingScans.get(buildOf(this))?.warnings ?? [])
                    if (!error)
                        warnOnce(this, warning);
                const scan = scansByBuild.get(buildOf(this));
                // a read it didn't see may need what it left out, or a copy of a
                // unit it declares in one function
                if ((scan?.verifies || scan?.replaced.size) && !error) {
                    const problem = await rollupUnseenOf(this, scan, othersByBuild.get(buildOf(this)), isTransformedId, (program, isBuilt) => requestResolving(bundlerResolveOf(this, isTransformedId), "unseen", program, isBuilt ? "the plugins after it" : undefined), realCwd());
                    // fails before the bundle is written
                    if (problem) {
                        throwBuildError(typeof problem === "string" ? problem : (writeLaterTransformMessage(problem)));
                    }
                }
            }
            finally {
                // what it scanned is stored once the build ends, before it returns, so
                // one killed before then leaves nothing the next build reads
                await request("ended").catch(() => undefined);
                if (isWatching === false)
                    restart();
            }
            if (error || !opts?.declare || isWatching || isServing)
                return;
            const declarations = declare(this.environment);
            for (const path in declarations.files) {
                const fileName = relative(declarations.root.split("\\").join("/"), path.split("\\").join("/"));
                if (fileName.startsWith("../"))
                    throwError(writeDeclaredOutsideMessage(path, declarations.root));
                this.emitFile({
                    type: "asset",
                    fileName,
                    source: declarations.files[path]
                });
            }
        },
        watchChange: reset,
        webpack: compiler => {
            setRoot(compiler.context);
            keepCompiler(compiler);
            setEnvironment(environmentOf(compiler));
            // as Rspack does, so a runtime from another version fails the build
            compiler.options.module.rules.push({
                test: /~arktype/,
                parser: { exportsPresence: "error" }
            });
            // read through a scheme, as each of unplugin's virtual modules
            // rewrites every other when webpack's watcher purges a file
            compiler.hooks.compilation.tap("arktype", (compilation, { normalModuleFactory }) => {
                normalModuleFactory.hooks.beforeResolve.tap("arktype", data => {
                    if (data.request.startsWith("~arktype/"))
                        data.request = moduleScheme + data.request;
                });
                normalModuleFactory.hooks.resolveForScheme
                    .for("arktype")
                    .tap("arktype", data => {
                    const id = idOfResource(data.resource);
                    loadModule(id);
                    data.path = data.resource;
                    // a virtual module resolves from the module it was written for
                    data.context = dirname(fileOf(importersById[id]));
                    return true;
                });
                compiler.webpack.NormalModule.getCompilationHooks(compilation)
                    .readResource.for("arktype")
                    .tap("arktype", context => {
                    leaveUncached({ compilation, loaderContext: context });
                    return loadModule(idOfResource(context.resource));
                });
            });
        },
        rspack: applyRspack,
        // unplugin gives the rspack hook only Rspack's own compiler
        rsbuild: {
            setup: (api) => api.modifyRspackConfig(config => {
                config.plugins.push({ apply: applyRspack });
            })
        },
        farm: {
            configResolved: (config) => {
                if (config.root)
                    setRoot(resolve(config.root));
                const mode = config.compilation?.mode;
                resolveIn(mode === "development");
                setEnvironment({ production: mode === "production", testing: false });
            }
        },
        rollup: {
            options: checkInputExternal,
            buildStart: rollupBuildStart,
            shouldTransformCachedModule
        },
        rolldown: {
            options(options) {
                definedByBundler = options.transform?.define;
                checkInputExternal.call(this, options);
            },
            buildStart: rollupBuildStart
        },
        bun: {
            setup: build => {
                const { conditions, external = [] } = build.config;
                // as esbuild, Bun.build has no mode, but may resolve for production
                setEnvironment({
                    production: [conditions].flat().includes("production"),
                    testing: false,
                    // Bun.build's target is a browser unless set
                    browser: (build.config.target ?? "browser") === "browser"
                });
                // Bun leaves what `external` names to itself, asking no plugin
                checkExternal(specifier => external.some((pattern) => matchesBunExternal(pattern, specifier)), specifier => writeExternalizedMessage(specifier, "external"), warning => console.warn(warning));
            }
        },
        esbuild: {
            // read before config, so a standalone build's arktype resolves
            // natively, outside the plugin's namespace
            onResolveFilter: /^arktype$|^~arktype\//,
            config: initialOptions => setRoot(initialOptions.absWorkingDir ?? process.cwd()),
            setup: build => {
                if (!build.initialOptions.bundle)
                    throwBuildError(unbundledMessage);
                // esbuild has no mode, but a build may resolve for production
                const production = !!build.initialOptions.conditions?.includes("production");
                const { format, platform = "browser" } = build.initialOptions;
                setEnvironment({
                    production,
                    testing: false,
                    // a bundle is an ES module where its format says, or by default
                    // for a neutral platform, the format esbuild's splitting requires
                    esm: (format ?? (platform === "neutral" ? "esm" : undefined)) === "esm",
                    // esbuild's platform is a browser unless set
                    browser: platform === "browser"
                });
                build.onDispose(restart);
                const esbuildResolve = esbuildResolverOf(build);
                const plugins = build.initialOptions.plugins ?? [];
                // a plugin after this one may load a module it leaves, unlike it was read
                const isLast = plugins[plugins.length - 1]?.name === "arktype";
                if (opts?.prune === true && !isLast)
                    throwBuildError(pruneBeforePluginMessage);
                const unread = unreadDefineOf(build.initialOptions.define);
                const program = prunesIn(production) && isLast && !unread ? `${++scans}` : undefined;
                if (prunesIn(production) && (!isLast || unread)) {
                    build.onStart(() => ({
                        warnings: [
                            {
                                text: unread ?
                                    writeUnprunedMessage(unread)
                                    : writeUnprunedMessage(...unprunedBeforePlugin)
                            }
                        ]
                    }));
                }
                const cwd = build.initialOptions.absWorkingDir ?? process.cwd();
                if (isStandalone)
                    checkEsbuildBundle(build, cwd);
                esbuildScan = undefined;
                const scan = {
                    scanned: undefined,
                    verifies: false,
                    holders: new Set(),
                    loaded: new Map()
                };
                if (program)
                    scanEsbuildBundle(build, program, scan, esbuildResolve, cwd);
                loadEsbuildModules(build, scan, esbuildResolve);
                if (variant)
                    resolveEsbuildVariant(build, variant);
                resolveEsbuildRuntime(build);
                // a unit holding a callback as text imports what that read from
                // the file declaring it, which esbuild resolves from no module
                // that isn't a file itself
                build.onResolve({ filter: absoluteSpecifier, namespace: pluginName }, args => args.importer.includes("~arktype/") ?
                    { path: args.path, namespace: "file" }
                    : undefined);
            }
        }
    };
    return meta.framework in checkingFrameworks ?
        [plugin, unwrittenChecker]
        : plugin;
});
export const precompile = {
    ...unplugin,
    // Bun.build ignores tsconfig's jsxImportSource where an onResolve hook
    // matches every import, so ours doesn't
    bun: (options) => {
        const plugin = unplugin.bun(options);
        return {
            ...plugin,
            setup: (build) => plugin.setup(new Proxy(build, {
                get: (target, key) => key === "onResolve" ?
                    (constraints, callback) => target.onResolve({ ...constraints, filter: ownSpecifier }, callback)
                    : Reflect.get(target, key)
            }))
        };
    }
};
const esbuildResolution = "arktype";
let scans = 0;
// each plugin whose transform runs after this one's, as any after it in the
// list does unless its transform's order is "pre", and any with order "post"
const laterTransformersOf = (plugins) => {
    const named = plugins;
    const own = named.findIndex(({ name }) => name === pluginName);
    return [
        ...new Set(named.flatMap(({ name, transform }, i) => {
            if (!name ||
                !transform ||
                isVitesOwn(name) ||
                name.startsWith(pluginName))
                return [];
            const { order } = transform;
            return order === "post" || (order !== "pre" && i > own) ? name : [];
        }))
    ];
};
const pluginName = "arktype";
// a file's path on any platform, as a module's id is
const absoluteSpecifier = /^(?:\/|[A-Za-z]:[/\\])/;
const checkerName = "arktype:unwritten";
// Vite's plugins, and Rolldown's it runs, which add no read of a validator
const isVitesOwn = (name) => /^(?:vite|builtin|native):/.test(name);
// a runtime module naming an issue feature, whose reads of it the build
// writes once it has read the program
const readsIssueFeatures = (file) => {
    if (!issueFeatureReader.test(file))
        return false;
    // as its file has it: what a cache kept of an earlier build names none
    const code = readFile(file);
    return code !== undefined && namesIssueFeature(code);
};
const isScriptModule = ({ type }) => type?.startsWith("javascript/") ?? true;
// the file a module reads as a script. What isn't one is followed like a
// generated module, as a wasm module may import one
const builtIdOf = (module) => {
    const { resource } = module;
    if (!resource || !isAbsolute(resource) || !isScriptModule(module))
        return;
    const file = fileOfResource(resource);
    return isAsset(file) ? undefined : file;
};
// Next.js's optimizePackageImports builds a package's entry as a module of
// re-exports for each set of names imported from it, so the bundle holds one
// file as several modules: `__barrel_optimize__?names=a,b!=!<file>`
const barrelRequest = "__barrel_optimize__";
const isBarrelModule = ({ matchResource }) => !!matchResource?.includes(barrelRequest);
// the specifier a module's text names, of the request Next.js builds its
// import under: `__barrel_optimize__?names=a,b!=!pkg` for `pkg`
const unbarreled = (request) => {
    const named = request.lastIndexOf("!=!");
    return named !== -1 && request.includes(barrelRequest) ?
        request.slice(named + 3)
        : request;
};
// webpack's DefinePlugin holds its definitions, and Rspack's its arguments
const definedProblemOf = ({ options }) => {
    for (const plugin of options.plugins ?? []) {
        const { definitions, name, _args, constructor } = (plugin ??
            {});
        // by name, as a config may construct it from another copy of webpack,
        // and not ProvidePlugin, which holds definitions of imports
        if (constructor?.name !== "DefinePlugin" && name !== "DefinePlugin")
            continue;
        const problem = unreadDefineOf(definitions ?? _args?.[0]);
        if (problem)
            return problem;
    }
};
// webpack leaves a side-effect-free module's re-exports unbuilt until a module
// asks for their names, and forgets what was asked of one that had none. A
// module written to import its validators has some, which nothing asks for
// again as what reads them is already built, so they'd be missing and nothing
// would say so. So what was asked is asked again ahead of its rebuild
const askAgainOf = ({ _lazyBarrels: barrels, moduleGraph: graph }, modules) => {
    if (!barrels)
        return;
    for (const module of modules) {
        barrels.request(module, [...graph.getIncomingConnections(module)].flatMap(({ dependency }) => dependency ?? []));
    }
};
// what's asked of a module, true for all of its exports. A star re-export asks
// for what's asked of it. Where a dependency doesn't say, it asks for all
const namesAskedOf = (graph, module, seen = new Set([module])) => {
    const names = new Set();
    for (const { dependency } of graph.getIncomingConnections(module)) {
        if (!dependency)
            continue;
        const { forwardId, lazyRole } = dependency;
        if (forwardId === null)
            continue;
        if (lazyRole === "*") {
            const parent = graph.getParentModule?.(dependency);
            if (seen.has(parent))
                continue;
            seen.add(parent);
            const asked = namesAskedOf(graph, parent, seen);
            if (asked === true)
                return true;
            for (const name of asked)
                names.add(name);
        }
        else if (typeof forwardId === "string")
            names.add(forwardId);
        else
            return true;
    }
    return names;
};
// an export of a module it wrote that's asked for yet unbuilt, as askAgainOf
// keeps from happening unless webpack comes to defer them otherwise. Nothing
// else would say so, and the read would find it undefined
const unbuiltReadOf = ({ moduleGraph: graph }, written) => {
    for (const module of written) {
        const unbuilt = module.dependencies.flatMap(dependency => (typeof dependency.name === "string" &&
            dependency.request !== undefined &&
            !graph.getModule(dependency)) ?
            dependency.name
            : []);
        if (!unbuilt.length)
            continue;
        const asked = namesAskedOf(graph, module);
        const read = unbuilt.find(name => asked === true || asked.has(name));
        if (read)
            return [fileOfResource(module.resource), read];
    }
};
// a request like `-!loader!./file` runs only the loader it names, so nothing the
// plugin writes of it reaches the bundle, which reads it as it was built
const loadsThroughPlugin = ({ loaders }) => !!loaders?.some(isPluginLoader);
const isPluginLoader = (loader) => isLoaderOf(loader, pluginName);
const isLoaderOf = ({ ident, loader }, name) => 
// Rspack writes a loader's ident into its path
ident === name || loader.endsWith(`??${name}`);
// the loaders a module runs after the plugin's, which webpack lists ahead of
// it, each by its path from its package or the project
const loadersAfterPluginOf = ({ loaders = [] }, cwd) => {
    const own = loaders.findIndex(isPluginLoader);
    return (loaders
        .slice(0, Math.max(own, 0))
        // its own check of each module, which writes nothing
        .filter(loader => !isLoaderOf(loader, checkerName))
        .map(({ loader }) => {
        const path = loader.split("?")[0];
        const parts = path.split(/[/\\]node_modules[/\\]/);
        const packaged = parts[parts.length - 1];
        return (packaged !== path ? packaged
            : isAbsolute(path) ? printablePathOf(cwd, path)
                : path).replace(/\\/g, "/");
    }));
};
// a program without each module as the loaders after the plugin built it,
// which it reads only once it wrote the program
const withoutBuilt = (program) => {
    const built = {};
    const modules = {};
    for (const id in program.modules) {
        const { built: code, ...module } = program.modules[id];
        modules[id] = module;
        if (code !== undefined)
            built[id] = code;
    }
    return [{ ...program, modules }, built];
};
// each module a compilation's entries reach, as the plugin reads them
const builtEntriesOf = (compilation, read, isTransformed) => {
    const built = new Map();
    const graph = compilation.moduleGraph;
    const unbuilt = [];
    const builtOf = (module) => {
        const known = built.get(module);
        if (known)
            return known;
        const id = builtIdOf(module);
        // one of the modules Next.js builds a listed package's entry as holds
        // some of the file's re-exports and nothing else, so it's read as its
        // file, which names each, and each import it was built with resolves
        // what the file names so
        const isBarrel = isBarrelModule(module);
        const transformed = !!id && isTransformed(id) && (isBarrel || loadsThroughPlugin(module));
        const of = {
            id,
            source: !id ? undefined
                : transformed ?
                    read.loaded.has(id) ?
                        read.loaded.get(id)
                        : readFile(id)
                    : dependencyOf(id) ? undefined
                        : module.originalSource?.()?.source().toString(),
            transformed,
            mappings: id && read.mappings.get(id),
            imports: [],
            built: transformed && !isBarrel ?
                module.originalSource?.()?.source().toString()
                : undefined
        };
        built.set(module, of);
        unbuilt.push([module, of]);
        return of;
    };
    const entries = [...compilation.entries.values(), compilation.globalEntry]
        .flatMap(entry => entry ? [...entry.dependencies, ...entry.includeDependencies] : [])
        .flatMap(dependency => {
        const module = graph.getModule(dependency);
        return module ? builtOf(module) : [];
    });
    const importsIn = ({ dependencies, blocks }, isDynamic) => [
        ...dependencies.flatMap(dependency => {
            const module = graph.getModule(dependency);
            return module ?
                {
                    specifier: dependency.request,
                    named: dependency.request && unbarreled(dependency.request),
                    isDynamic,
                    target: builtOf(module)
                }
                : [];
        }),
        ...blocks.flatMap(block => importsIn(block, true))
    ];
    for (const [module, of] of unbuilt) {
        const imports = importsIn(module, false);
        // where its file is no barrel, Next.js builds it as a re-export of
        // the file itself
        of.imports =
            isBarrelModule(module) ?
                imports.filter(({ target }) => target.id !== of.id)
                : imports;
    }
    return entries;
};
const arrive = (pending, id, code) => {
    const arrival = pending.arrivals.get(id);
    if (typeof arrival === "string")
        return;
    arrival?.resolve(code);
    pending.arrivals.set(id, code);
};
const arrivalOf = (pending, id) => {
    const arrival = pending.arrivals.get(id);
    if (typeof arrival === "string")
        return arrival;
    if (arrival)
        return arrival.promise;
    let resolve;
    const promise = new Promise(settle => (resolve = settle));
    pending.arrivals.set(id, { promise, resolve });
    return promise;
};
const warningsOf = (usage) => [usage.unpruned, usage.lost, usage.larger].filter(warning => warning !== undefined);
const unreadMessageOf = (e) => isOutOfMemory(e) ?
    writeUnprunedMessage(`@ark/aot's precompiler ran out of memory reading the bundle's modules, at its heap limit of ${e.limitMb} MB`, `To prune, give it more with NODE_OPTIONS=--max-old-space-size=${e.limitMb * 2}, or set prune: false to build them whole without this warning.`)
    : writeUnprunedMessage(`reading the bundle's modules threw ${String(e)}`);
// a plugin after this one may load a module unlike it was read
const unprunedBeforePlugin = [
    "a plugin follows arktype's among esbuild's plugins, which may load a module after it reads the bundle",
    "Move arktype's plugin last, or set prune: false to build them whole without this warning."
];
// how a hook's bundler resolves an import the precompiler can't, like an alias
// only its config names
const bundlerResolveOf = (context, isTransformed) => {
    const rollup = context;
    if (rollup.resolve) {
        return async (specifier, importer) => {
            if (ownSpecifier.test(specifier))
                return;
            const resolved = await resolveUnloaded(rollup, specifier, importer, isTransformed, { skipSelf: true });
            return (resolved &&
                !resolved.external &&
                isAbsolute(resolved.id) &&
                !resolved.id.includes("?")) ?
                resolved.id
                : undefined;
        };
    }
    // webpack and Rspack
    const loaderResolve = context
        .getNativeBuildContext?.()
        ?.loaderContext?.getResolve?.({ dependencyType: "esm" });
    if (loaderResolve) {
        return async (specifier, importer) => ownSpecifier.test(specifier) ? undefined : (loaderResolve(dirname(importer), specifier).catch(() => undefined));
    }
};
const rollupScanOf = async (context, program, inputs, isTransformed, 
// a module the plugin transforms, as it reaches the plugin
arrivalOf, mappingsOf, scan, cwd) => {
    // each module's resolution, as a plugin may resolve it with options to load it by
    const res = new Map();
    const entries = await rollupEntriesOf(context, inputs, res, cwd);
    if (typeof entries === "string")
        return { warnings: [writeUnprunedMessage(entries)] };
    // modules read as they reached the plugin, having no file
    const arrived = new Set();
    const scanned = await scanProgram(program, entries, {
        resolve: async (specifier, importer) => {
            const resolved = await bundledResolutionOf(context, specifier, importer, isTransformed);
            if (resolved)
                res.set(resolved.id, resolved);
            return resolved && resolved.id;
        },
        load: async (id) => {
            const loaded = () => context.load({ ...res.get(id), id }).then(info => info?.code ?? undefined, () => undefined);
            if (!isTransformed(id))
                return loaded();
            // read from its file whether or not it has reached the plugin, so
            // transform order can't change the scan or the bundle
            const file = fileOf(id);
            const source = readFile(file);
            if (source !== undefined)
                return source;
            // a virtual module written as a script, like Nuxt's, has no file,
            // so its plugin loads it, raced against its arrival
            arrived.add(file);
            return Promise.race([arrivalOf(file), loaded()]);
        },
        readFile,
        isTransformed,
        idOf: fileOf,
        cwd
    });
    if (typeof scanned === "string")
        return { warnings: [writeUnprunedMessage(scanned)] };
    for (const id of arrived)
        if (scanned.modules[id])
            scanned.modules[id].mappings = mappingsOf(id);
    const usage = await scan(scanned);
    return {
        read: usage.written ?
            {
                scanned,
                verifies: usage.verifies,
                replaced: new Set(usage.replaced),
                holders: new Set(usage.holders),
                loaded: new Map(),
                written: new Map(),
                issues: usage.issues
            }
            : undefined,
        warnings: warningsOf(usage)
    };
};
// the bundle's entries as modules, reading a page's module scripts as Vite
// builds them, or why one can't be scanned
const rollupEntriesOf = async (context, inputs, res, cwd) => {
    const entries = [];
    for (const input of inputs) {
        const resolved = await context.resolve(input, undefined, { isEntry: true });
        if (!resolved || resolved.external)
            return `the entry "${input}" doesn't resolve to a module`;
        res.set(resolved.id, resolved);
        if (!htmlId.test(resolved.id)) {
            entries.push({ id: resolved.id });
            continue;
        }
        const source = scriptsOf(readFileSync(resolved.id, "utf8"));
        if (source === undefined)
            return `${printablePathOf(cwd, resolved.id)} holds an inline module script, which it can't read before the build writes it as a module`;
        entries.push({ id: resolved.id, source });
    }
    return entries;
};
const htmlId = /\.html$/;
// why a Rollup, Rolldown or Vite bundle, read as it was built, may read what
// its scan left out: each module as it reached the plugin, then as the
// transforms after the plugin's built it
const rollupUnseenOf = async (context, scan, others, isTransformed, 
// why the program reads more as it reached the plugin, or what it reads
// as built, where it holds a module built otherwise
unseen, cwd) => {
    const built = (reason) => writeUnseenMessage(`as it built the bundle, ${reason}`);
    const entries = [];
    for (const id of context.getModuleIds()) {
        if (!context.getModuleInfo(id)?.isEntry || isAsset(id))
            continue;
        if (!htmlId.test(id)) {
            entries.push({ id });
            continue;
        }
        const source = scriptsOf(readFileSync(id, "utf8"));
        if (source === undefined) {
            return built(`${printablePathOf(cwd, id)} holds an inline module script, which it can't read`);
        }
        entries.push({ id, source });
    }
    // a module the bundle holds, as it built it
    const builtCode = (id) => context.getModuleInfo(id)?.code ?? undefined;
    // each module the plugin transformed, as it reached it
    const reached = {};
    // and as the transforms after the plugin's built it, where that differs
    const later = {};
    // one whose precompiled code they changed
    let rewritten;
    const program = await scanProgram(scan.scanned.key, entries, {
        resolve: async (specifier, importer) => {
            const resolved = await bundledResolutionOf(context, specifier, importer, isTransformed);
            return resolved && resolved.id;
        },
        load: async (id) => {
            if (!isTransformed(id)) {
                return (others?.get(fileOf(id)) ??
                    scan.scanned.modules[fileOf(id)]?.source ??
                    builtCode(id));
            }
            const file = fileOf(id);
            const loaded = scan.loaded.get(file);
            // null where the bundle loaded its file under two ids unalike
            if (loaded === null)
                return;
            // one the plugin didn't transform, as its file has it: the bundler kept
            // it from an earlier build, or the bundle doesn't hold it, as only
            // code a later plugin strips imported it, like an import TypeScript's
            // transform drops once only a validator the plugin wrote read it
            if (loaded === undefined)
                return scan.scanned.modules[file]?.source ?? readFile(file);
            const code = builtCode(id);
            const written = scan.written.get(file);
            if (code === undefined || code === (written?.code ?? loaded))
                return loaded;
            // read for what it imports as built, which a transform may add to
            const unwritten = unwrite({
                id: file,
                reached: loaded,
                written,
                built: code
            });
            if (unwritten === undefined)
                rewritten ??= file;
            if (unwritten === undefined || unwritten === loaded)
                return loaded;
            reached[file] = loaded;
            return (later[file] = unwritten);
        },
        // a dependency as built, as a plugin after this one may add an import to it
        readFile: path => builtCode(path) ?? readFile(path),
        isTransformed,
        idOf: fileOf,
        cwd
    });
    if (typeof program === "string")
        return built(program);
    const isBuilt = Object.keys(later).length > 0;
    const problem = await unseen({
        ...program,
        modules: flatMorph(program.modules, (id, module) => [
            id,
            id in later ?
                { ...module, source: reached[id], built: later[id] }
                : module
        ])
    }, isBuilt);
    return typeof problem !== "string" && rewritten !== undefined ?
        { id: rewritten, read: undefined }
        : problem;
};
// resolved as a require, which Rollup's CommonJS plugin leaves to the others,
// so no load runs a transform waiting on the scan
const resolveUnloaded = async (context, specifier, importer, isTransformed, options) => {
    const required = await context.resolve(specifier, importer, {
        ...options,
        ...asRequired
    });
    // a package may export another module to a require, so a dependency is resolved again
    return !required || required.external || isTransformed(required.id) ?
        required
        : context.resolve(specifier, importer, options);
};
// null where no bundle holds it: it's external, or a plugin refuses it, as
// React Router refuses a .server module in the client build
const bundledResolutionOf = async (context, specifier, importer, isTransformed) => {
    let resolved;
    try {
        resolved = await resolveUnloaded(context, specifier, importer, isTransformed);
    }
    catch {
        return null;
    }
    if (!resolved)
        return;
    return resolved.external ? null : resolved;
};
const asRequired = { custom: { "node-resolve": { isRequire: true } } };
const relativeSpecifier = /^\.\.?(?:\/|$)/;
// imports of a page's module scripts, or undefined where one is inline
const scriptsOf = (html) => {
    const imports = [];
    for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
        if (!/\btype\s*=\s*["']?module\b/i.test(tag))
            continue;
        const src = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
        if (!src)
            return;
        imports.push(`import ${JSON.stringify(src[1] ?? src[2] ?? src[3])}`);
    }
    return imports.join("\n");
};
const rollupImportsOf = (context, idOf = cachedFileOf()) => {
    const imports = { entries: [], modules: [], edges: [] };
    for (const id of context.getModuleIds()) {
        const info = context.getModuleInfo(id);
        if (!info)
            continue;
        imports.modules.push(idOf(id));
        if (info.isEntry)
            imports.entries.push(idOf(id));
        for (const target of [...info.importedIds, ...info.dynamicallyImportedIds])
            imports.edges.push([idOf(id), idOf(target)]);
    }
    return imports;
};
const cachedFileOf = () => {
    const files = new Map();
    return id => {
        let file = files.get(id);
        if (file === undefined)
            files.set(id, (file = fileOf(id)));
        return file;
    };
};
// the modules esbuild starts from, stdin as a file beside what it imports
const esbuildEntriesOf = async (build) => {
    const { entryPoints, absWorkingDir = process.cwd() } = build.initialOptions;
    const paths = Array.isArray(entryPoints) ?
        entryPoints.map(entry => (typeof entry === "string" ? entry : entry.in))
        : entryPoints && typeof entryPoints === "object" ?
            Object.values(entryPoints)
            : [];
    const entries = [];
    for (const path of paths) {
        const result = await build.resolve(esbuildEntryPathOf(path, absWorkingDir), {
            kind: "entry-point",
            resolveDir: absWorkingDir,
            pluginData: esbuildResolution
        });
        if (result.errors.length || result.namespace !== "file")
            return `the entry "${path}" doesn't resolve to a file`;
        entries.push({ id: result.path });
    }
    const entry = stdinEntryOf(build.initialOptions);
    if (entry)
        entries.push(entry);
    return entries;
};
// esbuild reads an entry naming a file in cwd as a path, though it would resolve it as a package
const esbuildEntryPathOf = (path, cwd) => (!isAbsolute(path) &&
    !/^\.\.?(?:\/|$)/.test(path) &&
    statSync(join(cwd, path), { throwIfNoEntry: false })?.isFile()) ?
    `./${path}`
    : path;
// esbuild's stdin, as a file beside what it imports
const stdinEntryOf = ({ stdin, absWorkingDir = process.cwd() }) => {
    if (!stdin)
        return;
    const ext = stdin.loader === "ts" || stdin.loader === "tsx" || stdin.loader === "jsx" ?
        stdin.loader
        : "js";
    return {
        id: join(stdin.resolveDir ?? absWorkingDir, `<stdin>.${ext}`),
        source: String(stdin.contents)
    };
};
// esbuild names stdin as a file only where both resolveDir and sourcefile are set
const isStdinOf = ({ stdin }, args) => stdin !== undefined &&
    (args.namespace === "" ||
        (stdin.resolveDir !== undefined &&
            stdin.sourcefile !== undefined &&
            args.importer === resolve(stdin.resolveDir, stdin.sourcefile)));
// what a production bundle's validators are read for, if the scan changes what the plugin writes
const esbuildScanOf = async (build, program, isTransformed, scan, cwd) => {
    const entries = await esbuildEntriesOf(build);
    if (typeof entries === "string")
        return { warnings: [writeUnprunedMessage(entries)] };
    const scanned = await scanProgram(program, entries, {
        resolve: async (specifier, importer, kind) => {
            const result = await build.resolve(specifier, {
                kind,
                importer,
                resolveDir: dirname(importer),
                pluginData: esbuildResolution
            });
            return (result.errors.length ? undefined
                : result.external ? null
                    : result.namespace === "file" ? result.path
                        : undefined);
        },
        readFile,
        isTransformed,
        idOf: fileOf,
        cwd
    });
    if (typeof scanned === "string")
        return { warnings: [writeUnprunedMessage(scanned)] };
    // each entry is its own bundle unless it splits what they share; an
    // injected module is unscanned
    scanned.isOneChunk =
        scanned.entries.length === 1 &&
            !build.initialOptions.splitting &&
            !build.initialOptions.inject?.length;
    const usage = await scan(scanned);
    return {
        read: usage.written ? [scanned, usage] : undefined,
        warnings: warningsOf(usage)
    };
};
const esbuildImportsOf = (metafile, cwd, scanned) => {
    const stdin = scanned?.entries.find(id => basename(id).startsWith("<stdin>."));
    const fileIdOf = cachedFileOf();
    const idOf = (path) => path === "<stdin>" ? stdin
        : /^[\w-]+:/.test(path) && !isAbsolute(path) ? undefined
            : fileIdOf(resolve(cwd, path));
    const imports = { entries: [], modules: [], edges: [] };
    for (const input in metafile.inputs) {
        // esbuild reads stdin from its options, as the scan did
        if (input !== "<stdin>")
            imports.modules.push(idOf(input));
        for (const { path, external } of metafile.inputs[input].imports) {
            const target = !external && idOf(path);
            if (target)
                imports.edges.push([idOf(input), target]);
        }
    }
    for (const output of Object.values(metafile.outputs)) {
        if (output.entryPoint !== undefined)
            imports.entries.push(idOf(output.entryPoint));
    }
    return imports;
};
// transformedId, which esbuild's Go regexes can read
const esbuildTransformed = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const esbuildLoaderOf = (path) => path.endsWith("x") ?
    path.endsWith(".tsx") ?
        "tsx"
        : "jsx"
    : /\.[cm]?ts$/.test(path) ? "ts"
        : "js";
// resolves what the precompiler can't, as the compiler resolves a module's
// import, where no loader is running to ask
const compilerResolveOf = (compiler) => {
    const resolver = compiler.resolverFactory.get("normal", {
        // webpack's and Rspack's
        dependencyType: "esm",
        dependencyCategory: "esm"
    });
    return async (specifier, importer) => ownSpecifier.test(specifier) ? undefined : (new Promise(done => resolver.resolve({}, dirname(importer), specifier, {}, (error, path) => done((!error && path) || undefined))));
};
// webpack and Rspack build for production where no mode is set
const environmentOf = (compiler) => ({
    production: (compiler.options.mode ?? "production") === "production",
    testing: false,
    browser: targetsBrowser(compiler.options.target)
});
// "web", a browserslist query or neither set, which webpack and Rspack read
// as one or the other; unknown where it's set false, for a plugin to decide
const targetsBrowser = (target) => target === false ? undefined
    : target === undefined ? true
        : [target]
            .flat()
            .some(name => name === "web" || name.startsWith("browserslist"));
const bundlerImportsOf = (modules, graph) => {
    const imports = { entries: [], modules: [], edges: [] };
    for (const module of modules) {
        if (module.resource === undefined)
            continue;
        const target = unescapedResource(module.resource);
        for (const { originModule } of graph.getIncomingConnections(module)) {
            const importer = originModule;
            if (importer) {
                imports.edges.push([
                    importer.resource && unescapedResource(importer.resource),
                    target
                ]);
            }
            else
                imports.entries.push(target);
        }
    }
    return imports;
};
// a pattern Bun.build's `external` takes, a package's name matching its subpaths
const matchesBunExternal = (pattern, specifier) => pattern.includes("*") ?
    new RegExp(`^${pattern
        .split("*")
        .map(part => part.replace(/[$()+./?[\\\]^{|}]/g, "\\$&"))
        .join(".*")}$`).test(specifier)
    : specifier === pattern || specifier.startsWith(`${pattern}/`);
// a Vite environment on a server leaves dependencies external unless told otherwise
const noExternalOptionOf = (environment) => environment?.config.consumer !== "server" ? undefined
    : environment.name === "ssr" ? "ssr.noExternal"
        : `environments.${environment.name}.resolve.noExternal`;
// a tool may leave a dependency external by the file it resolves to
const externalPackageOf = (specifier) => isAbsolute(specifier) ?
    (dependencyOf(specifier)?.[1] ?? specifier)
    : packageNameOf(specifier);
// Rolldown's module info has no isExternal, but no code for an external
const rollupBundleOf = (context) => {
    const bundle = { externals: [], files: [], importerOf: {} };
    const seen = new Set();
    const add = (id) => {
        if (seen.has(id))
            return;
        seen.add(id);
        const info = context.getModuleInfo(id);
        if (!info || (info.isExternal ?? info.code === null))
            bundle.externals.push(id);
        else
            bundle.files.push(id);
    };
    for (const id of context.getModuleIds()) {
        add(id);
        const info = context.getModuleInfo(id);
        for (const target of [
            ...(info?.importedIds ?? []),
            ...(info?.dynamicallyImportedIds ?? [])
        ]) {
            add(target);
            bundle.importerOf[target] ??= id;
        }
    }
    return bundle;
};
const esbuildBundleOf = (metafile, cwd) => ({
    externals: Object.values(metafile.outputs).flatMap(output => output.imports?.flatMap(entry => (entry.external ? entry.path : [])) ?? []),
    files: Object.keys(metafile.inputs).map(path => resolve(cwd, path)),
    importerOf: Object.fromEntries(Object.entries(metafile.inputs).flatMap(([path, { imports }]) => imports.flatMap(entry => entry.external ? [[entry.path, resolve(cwd, path)]] : [])))
});
// an external the runtime can't share: arktype as an entry, or a package the
// bundle holds a copy of too
const unsharedExternalOf = ({ externals, files }) => {
    const entry = externals.find(specifier => runtimeSpecifiers.includes(specifier));
    if (entry)
        return entry;
    const shared = externals.filter(specifier => externalizableSpecifiers.includes(specifier));
    if (!shared.length)
        return;
    const bundled = new Set(files.flatMap(file => (isAbsolute(file) ? packageOfFile(file) : [])));
    return shared.find(specifier => bundled.has(packageNameOf(specifier)));
};
const packagesByDir = new Map();
// a workspace's linked packages have their package.json outside node_modules
const packageOfFile = (file) => {
    const dir = dirname(file);
    if (packagesByDir.has(dir))
        return packagesByDir.get(dir);
    let name;
    try {
        const manifest = join(dir, "package.json");
        name = parsePackageManifest(readFileSync(manifest, "utf8"), manifest).name;
    }
    catch {
        name = dir === dirname(dir) ? undefined : packageOfFile(dir);
    }
    packagesByDir.set(dir, name);
    return name;
};
const externalizableSpecifiers = [
    ...runtimeSpecifiers,
    "arktype/runtime",
    "arktype/schema",
    "arktype/schema/runtime",
    "arktype/util"
];
// Next.js leaves the pages router's dependencies external on the server
// where bundlePagesRouterDependencies isn't set
const dependsOnNext = (root) => {
    const manifest = join(root, "package.json");
    if (!existsSync(manifest))
        return false;
    const { dependencies, devDependencies } = parsePackageManifest(readFileSync(manifest, "utf8"), manifest);
    return "next" in { ...dependencies, ...devDependencies };
};
const isExternalIn = (external, specifier) => typeof external === "function" ? !!external(specifier, undefined, false)
    : Array.isArray(external) ?
        external.some(option => isExternalIn(option, specifier))
        : external instanceof RegExp ? external.test(specifier)
            : external === specifier;
const noDiagnostics = () => ({ errors: [], warnings: [] });
// in webpack's filesystem cache or Rspack's persistent one, else ""
const storeDirIn = (cache) => {
    const options = cache;
    const dir = options?.type === "filesystem" ? options.cacheLocation
        : options?.type === "persistent" ? options.storage?.location
            : undefined;
    return dir ? join(dir, "arktype") : "";
};
// a bundler escapes each character of a module's path that would otherwise
// start its query or fragment, webpack with a NUL and Rspack with a zero width
// space, so a module of `/c#/main.ts` has the resource `/c\0#/main.ts`, which
// names no file
const unescapedResource = (resource) => resource.replace(/[\0\u200B]([\s\S])/g, "$1");
const fileOfResource = (resource) => fileOf(unescapedResource(resource));
// webpack's resource for a virtual module, e.g. `arktype:~arktype/<hash>`
const moduleScheme = "arktype:";
const idOfResource = (resource) => `\0${resource.slice(moduleScheme.length)}`;
// a module is named for what it holds, so one an earlier build stored holds the same
const storedNameOf = (id) => `${encodeURIComponent(id.slice("\0~arktype/".length))}.json`;
const internalSpecifiers = [
    "arktype/internal",
    "arktype/internal/precompiled.js"
];
const specifiersOf = (...specifiers) => new RegExp(`^(?:${specifiers.map(s => s.replace(/[$()*+./?[\\\]^{|}]/g, "\\$&")).join("|")})$`);
const shadowSpecifier = "@ark/aot/shadow";
// resolved by the plugin itself, never the bundler, which would ask the worker waiting on it
const ownSpecifier = new RegExp(`${specifiersOf(...runtimeSpecifiers, "arktype/runtime", ...internalSpecifiers, shadowSpecifier).source}|^~arktype\\/|${schemaSpecifier.source}`);
// each runs a plugin after the others, which reads what they write
const checkingFrameworks = {
    vite: 1,
    rollup: 1,
    rolldown: 1,
    webpack: 1,
    rspack: 1,
    rsbuild: 1
};
const tanstackSplitter = "tanstack-router:code-splitter:compile-reference-file";
const writeAheadOfSplitterMessage = (call) => `arktype's plugin is listed ahead of TanStack Router's, which splits a route's code after arktype's precompiles it, into modules it reads unprecompiled. List precompile.vite() after ${call} in vite.config's plugins.`;
// each reads the whole bundle before it writes a module
const pruningFrameworks = {
    vite: 1,
    rollup: 1,
    rolldown: 1,
    esbuild: 1,
    webpack: 1,
    rspack: 1,
    rsbuild: 1
};
// each says whether a build watches, which esbuild, Bun and Farm don't
const declaringFrameworks = {
    rollup: 1,
    rolldown: 1,
    vite: 1,
    webpack: 1,
    rspack: 1,
    rsbuild: 1
};
