import type * as ts from "typescript";
import { type ModuleResolver } from "./declareShapes.ts";
import type { Checker } from "./driver.ts";
export type { Checker };
export type NativeChecker = Exclude<Checker, "tsjs">;
export declare const checkers: readonly Checker[];
export interface DeclareOptions {
    cwd?: string | undefined;
    tsconfig?: string | undefined;
    checker?: Checker | undefined;
}
export interface Declarations {
    files: Record<string, string>;
    root: string;
    shapes: number;
    diagnostics: string;
    errors: number;
}
export declare const sharedDeclarationFile = "~arktype.d.ts";
export type Retyped = {
    printed: string;
    byNode?: undefined;
} | {
    printed: string | undefined;
    byNode: Map<ts.Node, string>;
    unnamedCycles: ts.Node[];
};
export interface DeclarationEmit {
    inferredByNode: Map<ts.Node, Inferred>;
    retype: (inferred: Inferred, declared: ts.TypeNode | undefined, source: ts.SourceFile, isAnyElided?: boolean) => Retyped | undefined;
    onElided: (fileName: string, name: string) => void;
}
export interface Frontend {
    configPath: string;
    ts: TypeScript;
    program: ts.Program;
    emitted: ts.SourceFile[];
    root: string;
    sharedPath: string;
    sourceRoot?: string | undefined;
    declarationPathByFile: Record<string, string | undefined>;
    resolveModule?: ModuleResolver | undefined;
    emitModules: (emit: DeclarationEmit) => Record<string, string>;
    finish: () => {
        diagnostics: string;
        errors: number;
        elided?: {
            fileName: string;
            name: string;
        }[];
    };
    dispose?: () => void;
}
export interface SolutionReferences {
    configPath: string;
    references: string[];
    diagnostics: string;
    errors: number;
}
export type OpenedDeclarationProject = Frontend | SolutionReferences;
export declare const maxSolutionProjects = 256;
export declare const realpathLongestAncestor: (path: string, cwd?: string) => string;
export declare const canonicalConfigPath: (path: string, cwd?: string) => string;
export declare class VirtualDeclarations {
    readonly cwd: string;
    readonly files: Map<string, string>;
    readonly dirs: Set<string>;
    constructor(cwd: string);
    addFile(fileName: string, content: string): void;
    add(emittedFiles: Record<string, string>): void;
    get(fileName: string): string | undefined;
    hasDir(dirName: string): boolean;
}
export declare const commonDirOf: (dirs: readonly string[], fallback: string) => string;
export type SourceRootOptions = {
    rootDir?: string | undefined;
    composite?: boolean | undefined;
};
export declare const sourceRootOf: (configPath: string, emitted: readonly {
    fileName: string;
}[], options: SourceRootOptions) => string;
export declare const emitDeclarations: (opts?: DeclareOptions) => Declarations;
export declare const defaultCheckerOf: (cwd: string) => Checker;
export declare const writeElidedMessage: (file: string, name: string) => string;
export declare const tsPath: (path: string) => string;
export declare const writeNoTsconfigMessage: (cwd: string) => string;
export declare const writeSharedCollisionMessage: (file: string) => string;
export declare const refuseDeclare: (opts: object | undefined, name: string) => void;
export declare const writeDeclareFrameworkMessage: (name: string) => string;
export declare const writeDeclaredOutsideMessage: (path: string, root: string) => string;
export type TypeScript = typeof ts & {
    getCheckFlags: (symbol: ts.Symbol) => number;
};
export declare const loadTypeScript: (cwd: string) => TypeScript;
export declare const parseConfig: (ts: TypeScript, cwd: string, tsconfig: string | undefined, diagnostics: ts.Diagnostic[]) => ts.ParsedCommandLine;
export declare const formatDiagnostics: (ts: TypeScript, diagnostics: ts.Diagnostic[], cwd: string) => string;
export declare const emittedFilesOf: (program: ts.Program, referencedFiles?: ReadonlySet<string>, canonical?: (path: string) => string) => ts.SourceFile[];
export interface Inferred {
    key: string;
    type: ts.Type;
    fileName: string;
    pos: number;
    end: number;
    namePos: number;
    nameEnd: number;
    isAliasing: boolean;
    printed?: string | undefined;
    isHolding?: boolean;
    isRefused?: true;
}
