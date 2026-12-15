// Hotel PMS API (ASP.NET Core + SQL Server).
// Run:   dotnet run            (or F5 in Visual Studio) -> http://localhost:4000/api
// Reset: dotnet run -- --reset-demo   drops all PMS tables, recreates them, loads demo data and exits.
using System.Text.Json;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.Data.SqlClient;
using Pms.Api;
using Pms.Api.Auth;
using Pms.Api.Db;
using Pms.Api.Domain;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton<Db>();
builder.Services.AddSingleton<Jwt>();
builder.Services.AddScoped<ReservationsService>();
builder.Services.AddScoped<FolioService>();
builder.Services.AddScoped<FrontDeskService>();
builder.Services.AddScoped<AuthFilter>();
builder.Services
    .AddControllers(o =>
    {
        o.Filters.AddService<AuthFilter>();
        o.AllowEmptyInputInBodyModelBinding = true;
    })
    // Keep snake_case names exactly as written (the frontend expects guest_name, res_no, ...).
    .AddJsonOptions(o =>
    {
        o.JsonSerializerOptions.PropertyNamingPolicy = null;
        o.JsonSerializerOptions.DictionaryKeyPolicy = null;
    });

var origins = (builder.Configuration["CORS_ORIGIN"] ?? "http://localhost:3000").Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(origins).AllowAnyHeader().AllowAnyMethod()));

var app = builder.Build();
var log = app.Logger;

var reset = args.Contains("--reset-demo");
await DbInit.Run(app.Services.GetRequiredService<Db>(), app.Configuration, log, reset);
if (reset) { log.LogInformation("Demo data reloaded"); return; }

// Errors -> { statusCode, message, error, ...extra } like the old API.
app.UseExceptionHandler(e => e.Run(async ctx =>
{
    var ex = ctx.Features.Get<IExceptionHandlerFeature>()?.Error;
    int status; string message; object? extra = null;
    switch (ex)
    {
        case ApiException a: status = a.Status; message = a.Message; extra = a.Extra; break;
        case SqlException { Number: 2627 or 2601 }: status = 409; message = "This code or number already exists"; break;
        default:
            status = 500; message = "Internal server error";
            log.LogError(ex, "Unhandled error on {Path}", ctx.Request.Path);
            break;
    }
    var body = new Dictionary<string, object?>
    {
        ["statusCode"] = status,
        ["message"] = message,
        ["error"] = status switch { 400 => "Bad Request", 401 => "Unauthorized", 403 => "Forbidden", 404 => "Not Found", 409 => "Conflict", _ => "Error" },
    };
    if (extra is not null)
        foreach (var p in JsonSerializer.SerializeToElement(extra).EnumerateObject()) body[p.Name] = p.Value;
    ctx.Response.StatusCode = status;
    await ctx.Response.WriteAsJsonAsync(body);
}));
app.UseStatusCodePages(async ctx =>
{
    var r = ctx.HttpContext.Response;
    if (r.HasStarted || r.ContentLength > 0) return;
    await r.WriteAsJsonAsync(new
    {
        statusCode = r.StatusCode,
        message = r.StatusCode == 404 ? $"Cannot {ctx.HttpContext.Request.Method} {ctx.HttpContext.Request.Path}" : "Error",
        error = r.StatusCode == 404 ? "Not Found" : "Error",
    });
});
app.UseCors();
app.MapControllers();

app.Lifetime.ApplicationStarted.Register(() => log.LogInformation("PMS API on {Urls} (/api)", string.Join(", ", app.Urls)));
app.Run();
