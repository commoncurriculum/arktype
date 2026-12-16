import type { IssueFeatures } from "arktype/internal/standalone.ts";
import type { PrecompilePluginOptions, RenderedDiagnostics } from "./driver.ts";
import type { PrecompileOptions } from "./precompile.ts";
export interface PrecompileHost {
    resolve(specifier: string, importer: string, isValueImport?: () => boolean): string | undefined;
    readFile(path: string): string | undefined;
    tsconfigOf?(importer: string): string | undefined;
}
export interface NodeHostOptions {
    conditions?: string[] | undefined;
    tsconfig?: string | undefined;
}
export declare const scriptExtensions: string[];
export declare const createNodeHost: (opts?: NodeHostOptions) => PrecompileHost;
export declare const createDevelopmentHost: (opts?: NodeHostOptions) => PrecompileHost;
export declare const readFile: (path: string) => string | undefined;
export declare const optsIn: (manifest: string | undefined, path?: string, warn?: (message: string) => void) => boolean;
export type DependencyMode = "aot" | "arktype";
export type DependencyModes = Record<string, DependencyMode>;
export declare const islandDependencySpecifier = "arktype/internal/islandDependency.js";
export declare const runsOnArktype: (importer: string | undefined, dependencies: DependencyModes | undefined, namesByDir?: PackageNamesByDir) => boolean;
export type PackageNamesByDir = Record<string, string | undefined>;
export declare const workspacePackageNameOf: (file: string, namesByDir?: PackageNamesByDir) => string | undefined;
export declare const dependencyOf: (file: string) => [root: string, name: string] | undefined;
export declare const fileOf: (id: string) => string;
export declare const realPathOf: (path: string) => string;
export declare const printablePathOf: (from: string, to: string) => string;
export declare const projectOf: (cwd: string) => string;
export declare const optedInPackagesOf: (cwd: string, dependencies?: DependencyModes, warn?: (message: string) => void) => string[];
export declare const dependsOnArktype: (name: string, from: string) => boolean;
export declare const modulesLoadingArktype: (specifier: string, from: string) => string[];
export declare const packageRootOf: (name: string, from: string) => string | undefined;
export declare const appendSourceMap: (code: string, map: object | undefined) => string;
export declare const runtimeSpecifiers: string[];
export declare const runtimePackages: string[];
export declare const resolvesToRuntime: (specifier: string, opts: PrecompileOptions | undefined) => boolean;
export type RuntimeVariant = "none" | "lean" | "none-lean";
export declare const runtimeVariantOf: (opts: PrecompileOptions | undefined) => RuntimeVariant | undefined;
export declare const resolvedVariantOf: (opts: PrecompileOptions | undefined) => RuntimeVariant | undefined;
export declare const schemaSpecifier: RegExp;
export declare const variantSpecifierOf: (specifier: string, variant: RuntimeVariant) => string | undefined;
export declare const issueFeaturesFile: RegExp;
export declare const writeIssueFeatures: (issues: IssueFeatures) => string;
export declare const narrowsIssues: (issues: IssueFeatures | undefined) => boolean;
export declare const transformedId: RegExp;
export declare const transformedFilterOf: (packages: string[]) => {
    include: RegExp;
    exclude: RegExp;
};
export declare const driverOptionsOf: (opts: PrecompilePluginOptions, isTestRunner: boolean) => PrecompilePluginOptions;
export declare const reportDiagnostics: (diagnostics: RenderedDiagnostics | undefined, warn: (warning: string) => void, fail?: (message: string) => never) => void;
export declare const isBuildError: (e: unknown) => e is Error;
export declare const rethrowAsBuildError: (e: unknown) => never;
export declare const throwBuildError: (message: string) => never;
export declare const packageNameOf: (specifier: string) => string;
export declare const arkPackageName: RegExp;
export declare const readsNodes: (importer: string | undefined) => boolean;
export declare const precompiledDependencyOf: (specifier: string, importer: string) => string | undefined;
export interface EmittedMap {
    mappings: string;
    sourcesContent?: (string | null)[];
}
export declare const mapToSource: (emitted: EmittedMap, precompiled: EmittedMap | undefined, source: string) => EmittedMap;
export declare const specifierOf: (importer: string, file: string) => string;
