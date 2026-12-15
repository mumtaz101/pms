using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

namespace Pms.Api.Db;

/// <summary>On start: wait for SQL Server, create the database if it is missing, run schema.sql, load demo data.</summary>
public static partial class DbInit
{
    [GeneratedRegex(@"^\s*GO\s*$", RegexOptions.Multiline | RegexOptions.IgnoreCase)] private static partial Regex GoRe();

    const string Tables = "folio_lines, folios, outlets, charge_codes, migrations, audit_log, reservation_nights, reservation_rooms, reservations, room_blocks, restrictions, " +
                          "daily_rates, rate_plan_prices, rate_plans, rooms, room_types, user_properties, users, properties";

    public static async Task Run(Db db, IConfiguration cfg, ILogger log, bool reset = false)
    {
        var csb = new SqlConnectionStringBuilder(db.ConnectionString);
        var dbName = csb.InitialCatalog;
        if (string.IsNullOrEmpty(dbName)) throw new InvalidOperationException("The connection string needs Database=...");
        csb.InitialCatalog = "master";

        // Wait for SQL Server (docker compose may start us first; the first SQL Server start takes ~20 s).
        for (var i = 0; ; i++)
        {
            try
            {
                await using var m = new SqlConnection(csb.ConnectionString);
                await m.OpenAsync();
                await using var cmd = m.CreateCommand();
                cmd.CommandText = $"IF DB_ID(@n) IS NULL EXEC('CREATE DATABASE [{dbName.Replace("]", "]]")}]')";
                cmd.Parameters.AddWithValue("@n", dbName);
                await cmd.ExecuteNonQueryAsync();
                break;
            }
            catch (SqlException) when (i < 45)
            {
                log.LogWarning("Waiting for SQL Server...");
                await Task.Delay(2000);
            }
        }

        await using var c = await db.Open();
        if (reset)
        {
            foreach (var t in Tables.Split(", "))
                await new Tx(c, null).Exec($"IF OBJECT_ID('dbo.{t}') IS NOT NULL DROP TABLE dbo.{t}");
            log.LogWarning("All PMS tables dropped");
        }
        var schema = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Db", "schema.sql"));
        foreach (var batch in GoRe().Split(schema).Where(b => !string.IsNullOrWhiteSpace(b)))
            await new Tx(c, null).Exec(batch);

        if (reset || !string.Equals(cfg["SEED"], "false", StringComparison.OrdinalIgnoreCase))
            await Seed.IfEmpty(db, log, cfg["SEED_BUSINESS_DATE"]);
        await Pms.Api.Domain.FolioSetup.Ensure(db, log);
    }
}
