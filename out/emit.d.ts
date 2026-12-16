import type { PrecompilePluginOptions } from "./driver.ts";
import { type RuntimeVariant } from "./host.ts";
export interface EmittedModules {
    files: Record<string, string>;
    errors: string[];
    warnings: string[];
}
export declare const emitPrecompiled: (opts?: PrecompilePluginOptions) => EmittedModules;
export declare const writeEmittedVariantMessage: (variant: RuntimeVariant) => string;
export declare const writeVersionMismatchMessage: (versionExport: string) => string;
export declare const writeUnemittedMessage: (tsconfig: string) => string;
