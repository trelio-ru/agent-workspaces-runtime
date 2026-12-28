// Continuation checks run in the hook and in the dispatcher before the
// company mirror is loaded. Both must throw the same trusted error that the
// MCP serializer recognises, without loading the mirror in the hook worker.
// A plain Error with a code property can also come from an external provider.
export class TrelioLocalContextError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
