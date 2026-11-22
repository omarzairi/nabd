using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using PatientPortal.Api.Http;

namespace PatientPortal.Tests.Http;

public sealed class HttpHelpersTests
{
    // RFC 7396, Appendix A (selection).
    [Theory]
    [InlineData("""{"a":"b"}""", """{"a":"c"}""", """{"a":"c"}""")]
    [InlineData("""{"a":"b"}""", """{"b":"c"}""", """{"a":"b","b":"c"}""")]
    [InlineData("""{"a":"b"}""", """{"a":null}""", """{}""")]
    [InlineData("""{"a":"b","b":"c"}""", """{"a":null}""", """{"b":"c"}""")]
    [InlineData("""{"a":["b"]}""", """{"a":"c"}""", """{"a":"c"}""")]
    [InlineData("""{"a":{"b":"c"}}""", """{"a":{"b":"d","c":null}}""", """{"a":{"b":"d"}}""")]
    [InlineData("""{"a":[{"b":"c"}]}""", """{"a":[1]}""", """{"a":[1]}""")]
    [InlineData("""{"e":null}""", """{"a":1}""", """{"e":null,"a":1}""")]
    [InlineData("""[1,2]""", """{"a":"b","c":null}""", """{"a":"b"}""")]
    [InlineData("""{}""", """{"a":{"bb":{"ccc":null}}}""", """{"a":{"bb":{}}}""")]
    public void Json_merge_patch_follows_rfc_7396(string target, string patch, string expected)
    {
        var result = JsonMergePatch.Apply(JsonNode.Parse(target), JsonNode.Parse(patch));

        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(expected), result), result?.ToJsonString());
    }

    [Fact]
    public void Cursor_has_the_shape_of_the_contract_example()
    {
        Assert.Equal("eyJvIjoyMH0", Paging.Encode(20));
        Assert.Equal(20, Paging.Decode("eyJvIjoyMH0"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("%%%")]
    [InlineData("eyJvIjotMX0")] // {"o":-1}
    [InlineData("eyJ4IjoxfQ")] // {"x":1}
    [InlineData("WzFd")] // [1]
    public void Undecodable_cursors_are_validation_errors(string cursor)
    {
        var error = Assert.Throws<RequestValidationException>(() => Paging.Decode(cursor));

        Assert.Equal("cursor", Assert.Single(error.Errors).Field);
    }

    [Theory]
    [InlineData("\"3\"", 3, true)]
    [InlineData("\"3\"", 4, false)]
    [InlineData("\"2\", \"3\"", 3, true)]
    [InlineData("*", 42, true)]
    [InlineData("W/\"3\"", 3, false)] // If-Match uses strong comparison
    [InlineData("3", 3, false)]
    [InlineData("\"abc\"", 3, false)]
    public void If_match_uses_strong_comparison(string header, int version, bool matches)
    {
        var request = new DefaultHttpContext().Request;
        request.Headers.IfMatch = header;

        Assert.Equal(matches, ETags.RequireIfMatch(request).Matches(version));
    }

    [Fact]
    public void Missing_if_match_is_428()
    {
        var error = Assert.Throws<HttpProblemException>(() => ETags.RequireIfMatch(new DefaultHttpContext().Request));

        Assert.Equal(StatusCodes.Status428PreconditionRequired, error.Status);
        Assert.Equal("PRECONDITION_REQUIRED", error.Code);
    }

    [Theory]
    [InlineData("2026-11-17T09:30:00Z", "2026-11-17T09:30:00")]
    [InlineData("2026-11-17T10:30:00+01:00", "2026-11-17T09:30:00")]
    [InlineData("2026-11-17t09:30:00.123456789z", "2026-11-17T09:30:00.1234567")]
    public void Rfc3339_date_times_are_converted_to_utc(string value, string expectedUtc)
    {
        var parsed = RequestParsing.DateTime(value, "from");

        Assert.Equal(DateTimeKind.Utc, parsed.Kind);
        Assert.Equal(DateTime.Parse(expectedUtc, System.Globalization.CultureInfo.InvariantCulture), DateTime.SpecifyKind(parsed, DateTimeKind.Unspecified));
    }

    [Theory]
    [InlineData("2026-11-17")]
    [InlineData("17/11/2026 09:30")]
    [InlineData("2026-11-17T09:30:00")]
    [InlineData("2026-13-17T09:30:00Z")]
    public void Non_rfc3339_date_times_are_rejected(string value)
    {
        Assert.Throws<RequestValidationException>(() => RequestParsing.DateTime(value, "from"));
    }
}
