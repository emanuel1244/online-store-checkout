/**
 * Railway Oriented Programming primitives.
 * A Result is either on the success track (ok) or on the failure track (err).
 * Once on the failure track, chained operations are skipped.
 */
export type Ok<T> = { readonly success: true; readonly value: T };
export type Err<E> = { readonly success: false; readonly error: E };
export type Result<T, E> = Ok<T> | Err<E>;

export const ok = <T>(value: T): Ok<T> => ({ success: true, value });
export const err = <E>(error: E): Err<E> => ({ success: false, error });

export const map = <T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> =>
  result.success ? ok(fn(result.value)) : result;

export const andThen = <T, U, E, F>(
  result: Result<T, E>,
  fn: (value: T) => Result<U, F>,
): Result<U, E | F> => (result.success ? fn(result.value) : result);

export type AsyncResult<T, E> = Promise<Result<T, E>>;

/**
 * Async pipeline: chains steps that each return a (possibly async) Result.
 * Stops at the first failure and returns it.
 */
export class Railway<T, E> {
  private constructor(private readonly current: Promise<Result<T, E>>) {}

  static from<T, E = never>(value: Result<T, E> | Promise<Result<T, E>>): Railway<T, E> {
    return new Railway(Promise.resolve(value));
  }

  static of<T>(value: T): Railway<T, never> {
    return new Railway(Promise.resolve(ok(value)));
  }

  andThen<U, F>(fn: (value: T) => Result<U, F> | Promise<Result<U, F>>): Railway<U, E | F> {
    const next = this.current.then(
      (result): Promise<Result<U, E | F>> =>
        result.success ? Promise.resolve(fn(result.value)) : Promise.resolve(result),
    );
    return new Railway(next);
  }

  map<U>(fn: (value: T) => U | Promise<U>): Railway<U, E> {
    const next = this.current.then(
      async (result): Promise<Result<U, E>> =>
        result.success ? ok(await fn(result.value)) : result,
    );
    return new Railway(next);
  }

  /** Runs a side-effect step that may fail, keeping the original value on success. */
  tap<F>(fn: (value: T) => Result<unknown, F> | Promise<Result<unknown, F>>): Railway<T, E | F> {
    return this.andThen(async (value) => {
      const result = await fn(value);
      return result.success ? ok(value) : result;
    });
  }

  run(): Promise<Result<T, E>> {
    return this.current;
  }
}
