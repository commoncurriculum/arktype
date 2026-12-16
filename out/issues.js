// the code, path and data of each issue a validator keeps
export const keptIssuesOf = (errors, 
// false reads every issue added, which a first-issue validator keeps one of
grouped = true) => keptOf(errors, grouped)
    .map(({ code, path, data }) => ({ code, path: [...path], data }))
    .sort((l, r) => (sortKeyOf(l) < sortKeyOf(r) ? -1 : 1));
// each issue a validator keeps, as arktype keeps every one added
export const keptOf = (errors, grouped = true) => [
    ...(grouped ? errors.issues : errors._)
];
// a TraversalError's errors, as any build's errors throw it
export const thrownErrorsOf = (thrown) => thrown instanceof Error && "arkErrors" in thrown ?
    thrown.arkErrors
    : undefined;
export const thrownIssuesOf = (thrown, grouped = true) => {
    const errors = thrownErrorsOf(thrown);
    return errors && keptIssuesOf(errors, grouped);
};
export const pathKeyOf = (path) => path.map(String).join("\0");
const sortKeyOf = (issue) => [...issue.path.map(String), issue.code].join("\0");
