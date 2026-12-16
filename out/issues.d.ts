import type { ArkErrors } from "arktype/schema";
import type { ArkIssue } from "arktype/schema/runtime";
export interface KeptIssue {
    code: string;
    path: PropertyKey[];
    data: unknown;
}
export declare const keptIssuesOf: (errors: ArkErrors, grouped?: boolean) => KeptIssue[];
export declare const keptOf: (errors: ArkErrors, grouped?: boolean) => ArkIssue[];
export declare const thrownErrorsOf: (thrown: unknown) => ArkErrors | undefined;
export declare const thrownIssuesOf: (thrown: unknown, grouped?: boolean) => KeptIssue[] | undefined;
export declare const pathKeyOf: (path: readonly PropertyKey[]) => string;
