import { type ErrorDetail, type MutatesInput } from "arktype/schema";
import "arktype/errors";
import "arktype/mutatesInput";
import { type Checks, type Optimization, type ValidatorMembers, type IssueFeatures } from "arktype/internal/standalone.ts";
import { type SourceMap } from "magic-string";
import type { Span } from "oxc-parser";
import { type Diagnostic } from "./diagnostics.ts";
import { ModuleGraph } from "./graph.ts";
import { type DependencyModes, type PrecompileHost } from "./host.ts";
import { Interpreter, type InterpreterOptions } from "./interpreter.ts";
import { SourceModule } from "./module.ts";
import type { Preset } from "./presets.ts";
import { type ScannedProgram, type ScannedUsage } from "./scan.ts";
import { type Site } from "./sites.ts";
import { type Strategy } from "./strategies.ts";
export * from "./messages.ts";
export * from "./presets.ts";
export * from "./settings.ts";
export * from "./strategies.ts";
export type PrecompileMode = "standalone" | "cache";
export interface PrecompileOptions extends InterpreterOptions {
    cwd?: string | undefined;
    /** settings for a goal, which any other setting overrides */
    preset?: Preset | undefined;
    /** the module calling configure(), or false if none does */
    config?: string | false | undefined;
    /** inline virtual modules, for hosts without them */
    inline?: boolean | undefined;
    /** what a factory checks at creation */
    creationChecks?: Checks | undefined;
    /** members a validator has besides validating */
    members?: ValidatorMembers | undefined;
    /** "first" stops at the first issue, "none" says only "is invalid" */
    errors?: ErrorDetail | undefined;
    freeze?: boolean | undefined;
    /** false creates validators as their modules load */
    lazy?: boolean | undefined;
    mutatesInput?: MutatesInput | undefined;
    /** "size" writes validators smaller and slower */
    optimize?: Optimization | undefined;
    /** "size" writes errors smaller and slower to read, defaulting to optimize */
    optimizeErrors?: Optimization | undefined;
    /** how a validator can be written, by name, beside "fastest" and "smallest" */
    strategies?: Record<string, Strategy> | undefined;
    /**
     * the strategy each module is written with, by its path or a glob from
     * cwd, or one of its declarations, as "src/money.ts#Money"; what no key
     * matches is written as optimize says
     */
    schemas?: Record<string, string> | undefined;
    /** trusts data to hold only own, enumerable keys, as JSON.parse's output does */
    jsonInput?: boolean | undefined;
    /** the chars a site's baked introspection may total, 1 MB by default */
    bakedLimit?: number | undefined;
    /** also create each site with arktype and throw where they diverge */
    shadow?: boolean | undefined;
    /** false keeps what no read in a production bundle needs */
    prune?: boolean | undefined;
    /** warn rather than fail where the output may throw at runtime */
    allowUnsafe?: boolean | undefined;
    /** false silences dropped-narrow warnings when a structural operation drops a root .narrow() */
    droppedNarrow?: boolean | undefined;
    /** packages that don't opt in, precompiled ("aot") or run on arktype */
    dependencies?: DependencyModes | undefined;
    /**
     * @internal whether validators are created at their first call: "large" for
     * a module writing enough, as Turbopack's production build sets, true for a
     * test, whatever it writes and in place of one function
     */
    defers?: boolean | "large" | undefined;
    /**
     * @internal true where the bundle is an ES module, strict throughout, as
     * esbuild's sets from its format: a writing traversal then needs no
     * "use strict" of its own
     */
    esm?: boolean | undefined;
}
export interface ReadProgram {
    modules: Record<string, {
        source: string;
        mappings?: string | undefined;
    }>;
    targets?: Record<string, Record<string, string>> | undefined;
    exposed?: readonly string[] | undefined;
    dynamicImports?: readonly string[] | undefined;
}
export interface ModuleAnalysis {
    sites: Site[];
    diagnostics: Diagnostic[];
    dependencies: string[];
}
export interface PrecompiledModule extends ModuleAnalysis {
    code: string;
    map: SourceMap | undefined;
    modules: Record<string, string>;
    issues?: IssueFeatures | undefined;
    chosen?: string[] | undefined;
    foldedHelpers: string[];
}
export type ArkPackage = "arktype";
export declare const precompileModule: (source: string, id: string, host: PrecompileHost, opts?: PrecompileOptions) => PrecompiledModule;
export declare class Precompiler {
    graph: ModuleGraph;
    interpreter: Interpreter;
    config: string | undefined;
    inline: boolean;
    private defers;
    checkHelpers: boolean;
    private mode;
    private configures;
    private shadow;
    private allowUnsafe;
    private droppedNarrow;
    private shadowContract;
    private members;
    private lackedMembers;
    private unsureLackedMembers;
    private errors;
    private variant;
    private mutatesInput;
    private standalone;
    private optimizeUnset;
    private strategies;
    private declarationsByModule;
    private configuration;
    private loadedBeforeConfigure;
    private configureCallsByModule;
    private readsByModule;
    private readCandidatesByModule;
    private candidatesByModule;
    private calledParamsByFn;
    private inertByModule;
    private namesArkById;
    private importsPatternsById;
    private valueSpecifiersById;
    private componentsById;
    private onCycleById;
    private exportsArkByModule;
    private arkBindingsById;
    private analysesByModule;
    private sitesByAnalyzing;
    private readsOffHolders;
    private sameEachRun;
    private siteModules;
    private declaresOnlyById;
    private runsApart;
    private runsOnce;
    private sharedWrites;
    private inlined;
    private analyzedProblem;
    private bindingsByInput;
    private refusalsByModule;
    private scopeReadsByModule;
    private analyzing;
    private schemaWarningSpans;
    private packagesByEntry;
    private copiesByPackage;
    private reportedDependencies;
    private intrinsicUnits;
    private runtimesById;
    private readModules;
    private usagesByProgram;
    constructor(host: PrecompileHost, opts?: PrecompileOptions);
    private get holdsIds();
    private isJsonImport;
    private rootOf;
    private readsMemberThrough;
    private isOffHolder;
    private canPruneIssues;
    private issuesOf;
    readProgram(program: ReadProgram | undefined): void;
    private viewOf;
    scan(program: ScannedProgram): ScannedUsage;
    private scopeNameOf;
    private internedIn;
    private scanAs;
    private unprunedAsWrittenOf;
    private cellsOf;
    private closedPredicateTextOf;
    private cellTextOf;
    private declaresOnly;
    private adoptCells;
    private isCreatedOnce;
    private isOneValueRead;
    private keepsName;
    private planProgram;
    private writeProgram;
    private restoreRuntimes;
    private writeSmaller;
    private linkProgram;
    unseenIn(program: ScannedProgram): string | undefined;
    unseenBuiltIn(program: ScannedProgram, after?: string): UnseenBuilt | undefined;
    private unseenMembersIn;
    private builtRuntimesOf;
    private unseenReadIn;
    private unbakedIn;
    private readsReplacedIn;
    private keptMembersMessageOf;
    private usedIn;
    private externalUsesArktypeCache;
    private externalMayUseArktype;
    private usageProgramOf;
    private readingsIn;
    private get decided();
    private importedBakesOf;
    private exportedValueOf;
    private isNonExtensibleCall;
    private isBindingNonExtensible;
    private isNodeNonExtensible;
    private isExportNonExtensible;
    private isSiteNonExtensible;
    private validatorExportsOf;
    private plannedRuntimeOf;
    private runtimeOfPlan;
    private linkWritten;
    private linkStrategy;
    private flattenWritten;
    private usageIn;
    forget(files: string[]): SourceModule[] | undefined;
    private writtenIn;
    isTransformed(id: string): boolean;
    analyze(source: string, id: string): ModuleAnalysis;
    analyzeSites(source: string, id: string): ModuleAnalysis;
    checkUnwritten(source: string, id: string, mappings?: string): Diagnostic[];
    private add;
    importsArk(source: string, id: string): boolean;
    private arkBindingSpecifiersOf;
    textImportsOf(source: string, id: string): string[];
    private followedImportsOf;
    private valueSpecifiersOf;
    textClosureOf(id: string, importsOf?: (id: string) => string[]): string[];
    private isOnCycle;
    private isKept;
    private namesArk;
    private exportsArk;
    private isArkExport;
    forgetCopies(): void;
    private readCopies;
    readDependency(importer: string, host?: "Turbopack"): {
        errors: string[];
        warnings: string[];
    };
    readDependenciesOf(ids: string[]): {
        errors: string[];
        warnings: string[];
    };
    transformedImportsOf(ids: string[], packages: string[]): string[];
    private packageOf;
    get ownManifests(): string[];
    private versionHintOf;
    private ownPackageOf;
    private copiesReportOf;
    precompile(source: string, id: string, mappings?: string, program?: string): PrecompiledModule;
    private flatUnscannedOf;
    private precompileUnscanned;
    private copyDiagnosticsOf;
    arkPackagesOf(id: string): ArkPackage[];
    private arkImportsOf;
    readCopiesOf(packages: ArkPackage[], importer: string): boolean;
    private writeStandalone;
    private inlineRegexCalls;
    private nameErrorsClass;
    private writeCachedUnits;
    private inlinedModuleOf;
    private insertImports;
    private configFirstOf;
    private markProgress;
    private receiveReadFirst;
    private isReachedEarly;
    private componentOf;
    private definesArk;
    private arktypeImportOf;
    private applyConfiguration;
    private withActive;
    get conflictsWithThread(): boolean;
    private bake;
    private dependenciesOfArtifact;
    get needsNewThread(): boolean;
    private readConfiguration;
    private filesOf;
    private sourceOf;
    private stampConfiguration;
    private planSites;
    private refusePlanned;
    private foldSites;
    private configuredOf;
    private writePlanned;
    private strategyOf;
    private optimizeOf;
    private optimizesOf;
    private chooseStrategies;
    private writesForSize;
    private sizesIn;
    choosingKeysOf(id: string, sites: readonly Span[]): string[];
    private choosesIn;
    private writesOf;
    private foldSite;
    private foldHeldSite;
    private replaceArktypeImports;
    private shadowCallOf;
    private checkRuntimeImports;
    private mockableHelpersOf;
    private assertKeyable;
    private droppedHolesOf;
    private factoryOf;
    private thunksOf;
    private receiveReferences;
    private receiveInputs;
    private isSetBefore;
    private isBindingSetBefore;
    private receiveHelper;
    private registerHelpers;
    private registeredHelpersOf;
    private standInOf;
    private suppliedHolesOf;
    private sourceNamed;
    private isIslandValue;
    private originOf;
    private inputExpressionOf;
    private refusal;
    private composedHintOf;
    private keyHoldingOf;
    private refuseWritten;
    private refuseThrown;
    private incomparableReasonsOf;
    private resolvesCaller;
    private configuredReasonsOf;
    private unsupportedReasonsOf;
    private analysisOf;
    private _analyze;
    private unparsedAnalysisOf;
    private refuseAnalyzed;
    private refuseStandInsRead;
    private reportReplacedRead;
    private standInSiteOf;
    private refusalOf;
    private sitesDefining;
    private standInsReachedBy;
    private quietFunctionsOf;
    private checkHelperReads;
    private foldedHelpersOf;
    private readsOf;
    private readCandidatesOf;
    private candidatesOf;
    private foldsCallsTo;
    private composesCall;
    private calledParamOf;
    private heldParamOf;
    private settle;
    private typeEndOf;
    private isInertRead;
    private isInert;
    private isInertStep;
    private isInertSite;
    private importedFromOf;
    private fallbackOf;
    private siteOf;
    private finalize;
    private receiveValue;
    private writtenElsewhereIn;
    private importerOf;
    private receiveReads;
    private receiveCalls;
    private receiveHelpers;
    private collectReferences;
    private fixedByOf;
    private isCreatedBy;
    private definitionOf;
    private inputOf;
    private holeOf;
    private diagnosticsOf;
    private opaqueHintOf;
    private configureCallsOf;
    private importsCodecs;
    private importsGraph;
    private importsPatterns;
    private importsSpecifier;
    private importClosureOf;
    private importsOf;
    private isErased;
    private importsIn;
    private configureStartOf;
    private checkConfigOrder;
    private createsTypeAtLoad;
    private callsCreatorAtLoad;
    private createsOnCall;
    private loadedBefore;
    private checkConfiguration;
    private checkConfiguredOptions;
    private evaluateConfiguration;
    private writeReasonsIn;
    private unresolvedReadsOf;
    private unresolvedImportOf;
    private isUnresolved;
    private checkStandalone;
    private frozenWriteDiagnosticsOf;
    private holeSpansOf;
    private strayImportDiagnosticsOf;
    private unavailableReadsIn;
    private scopeReadDiagnosticsOf;
    private refusedDefinitionOf;
    private isRefusedDefinition;
    private unavailableReadDiagnosticOf;
    private nodePackageDiagnosticsOf;
    private errorReaderDiagnostic;
    private importedEscapesOf;
    private importedStandInOf;
    private isReadableExport;
    private isDeclaredInIsland;
    private writeInto;
    private checkDynamicImports;
    private checkIslands;
    private variantIslandDiagnosticsOf;
    private visitIsland;
    private islandReadOf;
    private linkIslands;
    private isArktypeNamespace;
    private get unsafeSeverity();
    private unsafeHintOf;
    private diagnostic;
}
export interface UnseenBuilt {
    id: string | undefined;
    read: string;
    commonJs?: true;
    members?: string[] | undefined;
}
