// gRPC methods as endpoints. A gRPC method is verb GRPC with the route
// `<package.Service>/<Method>`, its full name as the .proto declares it: the
// same string on the backend endpoint, on a frontend call through a generated
// client, and (after a leading slash) in the HTTP/2 path an access log shows.
// Names are case-sensitive and never contain parameters, so they are compared
// whole, never by segment or suffix.

/** A full gRPC method name: dotted package and service, a slash, the method. */
export const GRPC_ROUTE =
  /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*\/[A-Za-z_][A-Za-z0-9_]*$/;

export const isGrpc = (verb: string) => verb.toUpperCase() === 'GRPC';

/** Service and method of a GRPC route, or null when it is not a full method name. */
export function grpcMethod(
  route: string,
): { service: string; method: string } | null {
  if (!GRPC_ROUTE.test(route)) return null;
  const [service, method] = route.split('/');
  return { service: service!, method: method! };
}

/**
 * The method a request path names, as an access log or gateway shows it:
 * leading slash and query string dropped (Connect sends side-effect-free
 * calls as GET with the message in the query). Null when it is not one.
 */
export function grpcPathOf(path: string): string | null {
  const name = path
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/^\/+/, '');
  return GRPC_ROUTE.test(name) ? name : null;
}

/** The HTTP verbs a gRPC method arrives with: POST (gRPC, gRPC-Web, Connect), GET (Connect, side-effect-free methods). */
export const GRPC_WIRE_VERBS = new Set(['POST', 'GET', 'GRPC']);
