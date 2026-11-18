export interface Config {
  /** Settings for the `rag` backend plugin (@internal/plugin-rag-backend). Backend only. */
  rag: {
    /**
     * The RAG query API base URL: the `QueryApiEndpoint` stack output, including the `/prod`
     * stage path. The plugin calls `<apiBaseUrl>/query` and `<apiBaseUrl>/feedback`.
     */
    apiBaseUrl: string;
    /**
     * How long the plugin waits for the RAG API, in milliseconds. Default 35000.
     */
    timeoutMs?: number;
    apiProtection?: {
      /**
       * How the plugin proves itself to the RAG API. Only `none` exists (default); any other
       * value fails at plugin start.
       */
      mode?: 'none';
    };
  };
}
