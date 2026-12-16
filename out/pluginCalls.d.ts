import type { PrecompilePluginOptions } from "./driver.ts";
export interface PluginCall {
    position: string;
    label: string;
    options: Record<string, unknown>;
    unread: string[];
}
export declare const pluginCallsIn: (cwd: string) => PluginCall[];
export declare const withPluginCalls: (calls: PluginCall[], given: PrecompilePluginOptions) => PrecompilePluginOptions;
export declare const pluginCallLinesOf: (calls: PluginCall[], given: PrecompilePluginOptions) => string[];
