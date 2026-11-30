export interface Config {
  /** Settings for the `rag` backend plugin (@internal/plugin-rag-backend). Backend only. */
  rag: {
    /**
     * The RAG query API base URL: the `QueryApiEndpoint` stack output, including the `/prod`
     * stage path. The plugin calls `<apiBaseUrl>/query` and `<apiBaseUrl>/feedback`.
     */
    apiBaseUrl: string;
    /**
     * How long the plugin waits for the RAG API, in milliseconds. The default is
     * `DEFAULT_TIMEOUT_MS` in `src/router.ts`. A value below 1 stops the plugin at start.
     */
    timeoutMs?: number;
    /**
     * The value of the RAG API's shared secret (`apiProtection: secret-header`, ADR-0020). When set,
     * the plugin sends it as the `x-rag-shared-secret` header on every call. Set it from the
     * environment, for example `sharedSecret: ${RAG_SHARED_SECRET}`; never commit the value.
     * @visibility secret
     */
    sharedSecret?: string;
    apiProtection?: {
      /**
       * Kept so existing app-config files stay valid. Only `none` exists (default); any other
       * value fails at plugin start. The shared secret is sent whenever `sharedSecret` is set.
       */
      mode?: 'none';
    };
  };
}
