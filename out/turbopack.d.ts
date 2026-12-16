import type { PrecompilePluginOptions } from "./driver.ts";
import { type NextConfigLike } from "./nextProgram.ts";
export interface TurbopackLoaderContext {
    resourcePath: string;
    rootContext?: string;
    getOptions(): PrecompilePluginOptions;
    mode?: string;
    addDependency(file: string): void;
    emitWarning(warning: Error): void;
    getResolve?(options: Record<string, unknown>): LoaderResolve;
    async?(): (error: Error | null, result?: string) => void;
}
type LoaderResolve = (context: string, request: string) => Promise<string>;
export default function (this: TurbopackLoaderContext, source: string): string | undefined;
type NextConfigOf<config, context> = config | ((phase: string, context: context) => config | Promise<config>);
/**
 * next.config's export, so `next build` reads the project as Next loads it,
 * before Turbopack starts: Turbopack's build cache then restores of an earlier
 * build only what this build's read left as it was
 */
export declare const withPrecompile: <config extends NextConfigLike, context = unknown>(config: NextConfigOf<config, context>) => (phase: string, context: context) => Promise<config>;
export {};
