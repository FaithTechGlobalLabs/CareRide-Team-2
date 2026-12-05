# Backend container conventions

When wiring dependencies in a backend container:

- Store collaborators in descriptively named private instance fields, using their architectural roles (such as `rideQueries` or `tokenVerifier`).
- Construct at most one class instance per statement. Initialize dependencies in separate field assignments before passing them to a consumer.
- Accept injectable collaborators by their field names and use `??` to select default implementations. Alias an imported default when needed to distinguish it from the constructor argument (for example, `databaseClient = defaultDatabaseClient`).
- Initialize a consumer's dependencies before assigning the consumer with its injected value or default construction. Be aware that this eagerly constructs default dependencies even when the consumer itself is injected.
