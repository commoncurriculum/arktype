import type { PrecompilePluginOptions } from "./driver.ts";
import { type Diagnostic } from "./diagnostics.ts";
export interface CheckDiagnostic {
    severity: Diagnostic["severity"];
    rule?: Diagnostic["rule"];
    file?: string;
    line?: number;
    column?: number;
    start?: number;
    end?: number;
    message: string;
    reasons?: string[];
    hint?: string;
}
export interface CheckReport {
    lines: string[];
    sites: number;
    accepted: number;
    islands: number;
    rate: number;
    errorsOutsideSites: number;
    errors: number;
    files: number;
    diagnostics: CheckDiagnostic[];
}
export declare const writeNoSourcesMessage: (patterns: string[], cwd: string) => string;
export declare const writeSkippedSourcesMessage: (patterns: string[]) => string;
export declare const writeMissingTsconfigMessage: (tsconfig: string) => string;
export declare const check: (patterns: string[], opts?: PrecompilePluginOptions) => CheckReport;
export declare const countOf: (n: number, noun: string) => string;
