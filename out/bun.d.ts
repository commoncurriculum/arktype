import type { PrecompilePluginOptions } from "./driver.ts";
export interface BunPluginBuilder {
    module(specifier: string, load: () => {
        contents: string;
        loader: "js";
    }): void;
    onLoad(constraints: {
        filter: RegExp;
    }, load: (args: {
        path: string;
    }) => Promise<{
        contents: string;
    }>): void;
}
export interface BunPlugin {
    name: string;
    setup(build: BunPluginBuilder): void;
}
export declare const precompile: (opts?: PrecompilePluginOptions) => BunPlugin;
