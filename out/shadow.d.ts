export interface ShadowContract {
    members?: {
        meta?: boolean;
    };
    mutatesInput?: true | "always";
    errors?: "first" | "none";
}
export declare const shadow: (site: string, precompile: (...args: unknown[]) => unknown, define: (...args: unknown[]) => unknown, callbacks: readonly number[], proved: readonly number[], ...args: unknown[]) => unknown;
export declare const shadowUnder: (contract: ShadowContract, site: string, precompile: (...args: unknown[]) => unknown, define: (...args: unknown[]) => unknown, callbacks: readonly number[], proved: readonly number[], ...args: unknown[]) => unknown;
