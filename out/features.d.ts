import type { IssueFeatures } from "arktype/internal/standalone.ts";
export declare const issueFeatureReader: RegExp;
export declare const namesIssueFeature: (code: string) => boolean;
/**
 * A runtime module with each read of an issue feature it imports written as what
 * a build found the feature to be, e.g. `reportsIndices && typeof k === "number"`
 * as `(false) && typeof k === "number"`, and the import left out. A bundler that doesn't
 * inline a constant across modules, like the webpack 5.98 Next builds with,
 * otherwise leaves each read to its minifier, and SWC folds none of them in a
 * chunk of megabytes.
 *
 * Undefined where the module reads none.
 */
export declare const writeIssueFeaturesInto: (id: string, code: string, issues: IssueFeatures) => string | undefined;
