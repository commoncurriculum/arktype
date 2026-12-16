import type { SourceMap } from "magic-string";
import { type MessagePort } from "node:worker_threads";
import { type NodeHostOptions } from "./host.ts";
import { type Diagnostic } from "./diagnostics.ts";
import { Precompiler, type PrecompileOptions, type ReadProgram } from "./precompile.ts";
import type { ScannedProgram } from "./scan.ts";
import type { Site } from "./sites.ts";
export type Checker = "tsjs" | "tsgo" | "tsrs";
export interface PrecompilePluginOptions extends PrecompileOptions, NodeHostOptions {
}
export declare const createPrecompiler: (opts?: PrecompilePluginOptions) => Precompiler;
export interface RenderedDiagnostics {
    errors: string[];
    warnings: string[];
}
export interface PrecompilerWorkerData {
    precompilerOptions: PrecompilePluginOptions;
    leavesDependencies?: boolean | undefined;
    port?: MessagePort | undefined;
    answered?: Int32Array | undefined;
    lifeline?: MessagePort | undefined;
    resolver?: MessagePort | undefined;
    resolved?: Int32Array | undefined;
    resolveTimeout?: number | undefined;
}
export type PrecompileRequest = [
    kind: "transform",
    source: string,
    id: string,
    mappings?: string | undefined,
    program?: string | undefined
] | [kind: "scan", program: ScannedProgram] | [
    kind: "unseen",
    program: ScannedProgram,
    after?: string | undefined
] | [kind: "unseenBuilt", program: ScannedProgram] | [kind: "program", program: ReadProgram] | [kind: "check", source: string, id: string] | [
    kind: "checkUnwritten",
    source: string,
    id: string,
    mappings?: string | undefined
] | [kind: "lint", source: string, id: string] | [kind: "readDependency", importer: string] | [kind: "readDependencies", ids: string[]] | [kind: "transformedImports", ids: string[], packages: string[]] | [kind: "reset"] | [kind: "refresh"] | [kind: "ended"] | [kind: "close"];
export interface InlineModule extends RenderedDiagnostics {
    code: string | undefined;
}
export interface TransformedModule extends InlineModule {
    map: SourceMap | undefined;
    dependencies: string[];
    modules: Record<string, string>;
    foldedHelpers: string[];
}
export type PrecompileAnswer = {
    result: unknown;
} | {
    error: unknown;
};
export interface CheckedModule {
    sites: Pick<Site, "start" | "end" | "line" | "column" | "status" | "strategy">[];
    diagnostics: Diagnostic[];
    schemaKeys: string[];
}
export interface KeyedModule extends InlineModule {
    files: string[];
}
export interface PrecompiledKeyedModule extends KeyedModule {
    unresolved: [specifier: string, importer: string][];
}
export interface KeyedPrecompiler {
    precompile(source: string, id: string): PrecompiledKeyedModule;
    readDependency(importer: string): RenderedDiagnostics;
    learn(resolved: [specifier: string, importer: string, path: string | undefined][]): boolean;
}
export declare const createKeyedPrecompiler: (opts: PrecompilePluginOptions) => KeyedPrecompiler;
