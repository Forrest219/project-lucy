package io.lucy.dataapi;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * REQ-0198 v1.7 — Thin Java 11+ client for Lucy Governed Semantic Data API.
 * Uses standard java.net.http.HttpClient, strict BigDecimal integer-cent validation,
 * and B2 monotonic-clock conservative cursor deadline checks (System.nanoTime()).
 */
public final class LucyDataApiClient {
    private static final Pattern EXACT_DECIMAL_RE = Pattern.compile("^-?(0|[1-9][0-9]{0,15})\\.[0-9]{2}$");
    private static final BigInteger MAX_CENTS = new BigInteger("999999999999999999");
    private static final BigInteger MIN_CENTS = MAX_CENTS.negate();
    private static final int MAX_RETRIES = 2;

    private final String baseUrl;
    private final String bearerToken;
    private final HttpClient httpClient;
    private final Duration timeout;

    public LucyDataApiClient(String baseUrl, String bearerToken, Duration timeout) {
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        this.bearerToken = bearerToken;
        this.timeout = timeout;
        this.httpClient = HttpClient.newBuilder().connectTimeout(timeout).build();
    }

    public static BigInteger parseExactCnyCents(String raw) {
        if (raw == null || !EXACT_DECIMAL_RE.matcher(raw).matches() || "-0.00".equals(raw)) {
            throw new IllegalArgumentException("Invalid exact DECIMAL(18,2) string: " + raw);
        }
        BigDecimal dec = new BigDecimal(raw);
        BigInteger cents = dec.movePointRight(2).toBigIntegerExact();
        if (cents.compareTo(MAX_CENTS) > 0 || cents.compareTo(MIN_CENTS) < 0) {
            throw new IllegalArgumentException("Decimal out of DECIMAL(18,2) range: " + raw);
        }
        return cents;
    }

    public HttpResponse<String> getOpenApi() throws Exception {
        return sendWithRetry("GET", "/openapi.json", null, Map.of(), Long.MAX_VALUE);
    }

    public HttpResponse<String> listCatalog(String queryString, String cursor, long deadlineNanos) throws Exception {
        Map<String, String> headers = cursor != null ? Map.of("Lucy-Catalog-Cursor", cursor) : Map.of();
        String path = (queryString == null || queryString.isEmpty()) ? "/catalog" : "/catalog?" + queryString;
        return sendWithRetry("GET", path, null, headers, deadlineNanos);
    }

    public HttpResponse<String> queryMetrics(String jsonBody, long deadlineNanos) throws Exception {
        return sendWithRetry("POST", "/query", jsonBody, Map.of("Content-Type", "application/json"), deadlineNanos);
    }

    private HttpResponse<String> sendWithRetry(
            String method,
            String path,
            String body,
            Map<String, String> extraHeaders,
            long deadlineNanos
    ) throws Exception {
        int attempt = 0;
        while (true) {
            long nowNanos = System.nanoTime();
            if (deadlineNanos != Long.MAX_VALUE && nowNanos >= deadlineNanos) {
                throw new IllegalStateException("Cursor or job deadline reached before dispatch");
            }
            HttpRequest.Builder builder = HttpRequest.newBuilder()
                    .uri(URI.create(baseUrl + path))
                    .timeout(timeout)
                    .header("Authorization", "Bearer " + bearerToken)
                    .header("Accept", "application/json");
            extraHeaders.forEach(builder::header);
            if ("POST".equals(method)) {
                builder.POST(HttpRequest.BodyPublishers.ofString(body != null ? body : "{}"));
            } else {
                builder.GET();
            }
            HttpResponse<String> resp = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            int status = resp.statusCode();
            boolean retryable = status == 429 || (status == 503 && resp.body().contains("DATA_API_UNAVAILABLE"));
            if (retryable && attempt < MAX_RETRIES) {
                long retryAfterSec = resp.headers().firstValue("Retry-After")
                        .map(Long::parseLong)
                        .orElse(0L);
                if (retryAfterSec > 0) {
                    long waitNanos = retryAfterSec * 1_000_000_000L;
                    long afterNanos = System.nanoTime();
                    if (deadlineNanos == Long.MAX_VALUE || afterNanos + waitNanos < deadlineNanos) {
                        Thread.sleep(retryAfterSec * 1000L);
                        attempt++;
                        continue;
                    }
                }
            }
            return resp;
        }
    }
}
