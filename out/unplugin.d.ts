import { type UnpluginInstance } from "unplugin";
import type { Checker, PrecompilePluginOptions } from "./driver.ts";
export type { PrecompilePluginOptions } from "./driver.ts";
export interface PrecompileUnpluginOptions extends PrecompilePluginOptions {
    declare?: boolean | undefined;
    checker?: Checker | undefined;
}
type Options = PrecompileUnpluginOptions | undefined;
export type PrecompileUnplugin = Omit<UnpluginInstance<Options, false>, keyof typeof checkingFrameworks> & Pick<UnpluginInstance<Options, true>, keyof typeof checkingFrameworks>;
export declare const precompile: PrecompileUnplugin;
declare const checkingFrameworks: {
    readonly vite: 1;
    readonly rollup: 1;
    readonly rolldown: 1;
    readonly webpack: 1;
    readonly rspack: 1;
    readonly rsbuild: 1;
};
