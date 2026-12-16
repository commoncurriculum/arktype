export interface BuiltModule {
    id: string;
    reached: string;
    written: WrittenModule | undefined;
    built: string;
}
export interface WrittenModule {
    code: string;
    mappings: string;
}
export declare const unwrite: ({ id, reached, written, built }: BuiltModule) => string | undefined;
