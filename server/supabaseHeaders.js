export function createSupabaseHeaders({
    serviceRoleKey,
    apiKey,
    userToken,
    includeContentType = false,
} = {}) {
    const headers = {};
    if (serviceRoleKey?.startsWith("sb_secret_")) {
        headers.apikey = serviceRoleKey;
    } else {
        headers.apikey = apiKey || serviceRoleKey || userToken;
        const bearerToken = serviceRoleKey || userToken;
        if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
    }
    if (includeContentType) headers["Content-Type"] = "application/json";
    return headers;
}
