export class DynamicValue {
    module;
    node;
    message;
    cause;
    // may be a Standard Schema held as a hole
    isOpaque;
    code;
    constructor(module, node, message, cause, code, isOpaque = code === "parameter" || code === "opaque" || !!cause?.isOpaque) {
        this.module = module;
        this.node = node;
        this.message = message;
        this.cause = cause;
        this.code = code;
        this.isOpaque = isOpaque;
    }
    hasCode(code) {
        for (let link = this; link; link = link.cause)
            if (link.code === code)
                return true;
        return false;
    }
    // a value the site computes with can't be held as a hole
    asOperand() {
        return this.isOpaque ?
            new DynamicValue(this.module, this.node, this.message, this.cause, this.code, false)
            : this;
    }
}
export const chainOf = (dynamic) => {
    const result = [];
    for (let link = dynamic; link; link = link.cause)
        result.push(link.message);
    return result;
};
