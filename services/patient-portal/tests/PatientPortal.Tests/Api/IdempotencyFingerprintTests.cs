using System.Text;
using Microsoft.AspNetCore.Http;
using PatientPortal.Api.Http;

namespace PatientPortal.Tests.Api;

/// <summary>The idempotency fingerprint depends on the meaning of the body, not on its member order or spacing.</summary>
public sealed class IdempotencyFingerprintTests
{
    private static Task<string> FingerprintOf(string body, string path = "/api/v1/patients/p/appointments")
    {
        var context = new DefaultHttpContext();
        context.Request.Method = HttpMethods.Post;
        context.Request.Path = path;
        context.Request.Body = new MemoryStream(Encoding.UTF8.GetBytes(body));
        return IdempotencyFilter.FingerprintAsync(context.Request);
    }

    [Fact]
    public async Task Member_order_and_whitespace_do_not_change_the_fingerprint()
    {
        var reference = await FingerprintOf("""{"slotId":"s-1","mode":"IN_PERSON","reason":{"text":"Contrôle","codes":["a","b"]}}""");

        var reordered = await FingerprintOf("""
            { "reason": { "codes": ["a", "b"], "text": "Contrôle" }, "mode": "IN_PERSON", "slotId": "s-1" }
            """);

        Assert.Equal(reference, reordered);
    }

    [Fact]
    public async Task A_different_value_array_order_or_path_changes_the_fingerprint()
    {
        var reference = await FingerprintOf("""{"slotId":"s-1","codes":["a","b"]}""");

        Assert.NotEqual(reference, await FingerprintOf("""{"slotId":"s-2","codes":["a","b"]}"""));
        Assert.NotEqual(reference, await FingerprintOf("""{"slotId":"s-1","codes":["b","a"]}"""));
        Assert.NotEqual(reference, await FingerprintOf("""{"slotId":"s-1","codes":["a","b"]}""", "/api/v1/emergencies"));
    }

    [Fact]
    public async Task A_body_that_is_not_json_is_fingerprinted_verbatim()
    {
        Assert.Equal(await FingerprintOf("not json"), await FingerprintOf("not json"));
        Assert.NotEqual(await FingerprintOf("not json"), await FingerprintOf("not json "));
    }
}
