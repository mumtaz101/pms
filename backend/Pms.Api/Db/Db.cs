using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Text.Json.Nodes;
using Dapper;
using Microsoft.Data.SqlClient;

namespace Pms.Api.Db;

/// <summary>A row as the API returns it: column name -> JSON-friendly value.</summary>
public class Row : Dictionary<string, object?>
{
    public Row() : base(StringComparer.Ordinal) { }
    public int Int(string k) => Convert.ToInt32(this[k], CultureInfo.InvariantCulture);
    public decimal Dec(string k) => Convert.ToDecimal(this[k], CultureInfo.InvariantCulture);
    public string Str(string k) => Convert.ToString(this[k], CultureInfo.InvariantCulture) ?? "";
    public string? StrOrNull(string k) => this[k] is null ? null : Convert.ToString(this[k], CultureInfo.InvariantCulture);
    public bool Bool(string k) => this[k] is bool b && b;
}

/// <summary>
/// Thin data layer over SQL Server: plain SQL with Dapper parameters, rows read into <see cref="Row"/>.
/// DATE columns come back as 'YYYY-MM-DD' strings, DECIMAL as numbers, DATETIME2 as UTC ISO strings and
/// the JSON text columns (permissions, detail, nights) as parsed JSON, so the API answers exactly like before.
/// </summary>
public class Db(IConfiguration cfg)
{
    static readonly HashSet<string> JsonColumns = ["permissions", "detail", "nights"];

    public string ConnectionString { get; } = cfg.GetConnectionString("Pms")
        ?? throw new InvalidOperationException("Set ConnectionStrings:Pms (appsettings.json or env ConnectionStrings__Pms)");

    public async Task<SqlConnection> Open()
    {
        var c = new SqlConnection(ConnectionString);
        await c.OpenAsync();
        return c;
    }

    public async Task<List<Row>> Q(string sql, object? args = null)
    {
        await using var c = await Open();
        return await new Tx(c, null).Q(sql, args);
    }

    public async Task<Row?> One(string sql, object? args = null) => (await Q(sql, args)).FirstOrDefault();

    public async Task<int> Exec(string sql, object? args = null)
    {
        await using var c = await Open();
        return await c.ExecuteAsync(sql, args);
    }

    /// <summary>Runs fn inside one transaction; rolls back on any exception.</summary>
    public async Task<T> InTx<T>(Func<Tx, Task<T>> fn)
    {
        await using var c = await Open();
        await using var t = (SqlTransaction)await c.BeginTransactionAsync(IsolationLevel.ReadCommitted);
        try
        {
            var r = await fn(new Tx(c, t));
            await t.CommitAsync();
            return r;
        }
        catch
        {
            await t.RollbackAsync();
            throw;
        }
    }

    internal static async Task<List<Row>> Read(DbDataReader r)
    {
        var list = new List<Row>();
        while (await r.ReadAsync())
        {
            var row = new Row();
            for (var i = 0; i < r.FieldCount; i++)
            {
                var name = r.GetName(i);
                if (r.IsDBNull(i)) { row[name] = null; continue; }
                var v = r.GetValue(i);
                row[name] = v switch
                {
                    DateTime d when r.GetDataTypeName(i) == "date" => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    DateTime d => DateTime.SpecifyKind(d, DateTimeKind.Utc).ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture),
                    decimal m => (double)m,
                    string s when JsonColumns.Contains(name) && s.Length > 0 && (s[0] == '[' || s[0] == '{') => JsonNode.Parse(s),
                    _ => v,
                };
            }
            list.Add(row);
        }
        return list;
    }
}

/// <summary>A connection (and maybe a transaction) that queries run on.</summary>
public class Tx(SqlConnection conn, SqlTransaction? tx)
{
    public SqlConnection Conn => conn;

    public async Task<List<Row>> Q(string sql, object? args = null)
    {
        await using var r = await conn.ExecuteReaderAsync(sql, args, tx);
        return await Db.Read(r);
    }

    public async Task<Row?> One(string sql, object? args = null) => (await Q(sql, args)).FirstOrDefault();

    public Task<int> Exec(string sql, object? args = null) => conn.ExecuteAsync(sql, args, tx);

    public Task<T?> Scalar<T>(string sql, object? args = null) => conn.ExecuteScalarAsync<T>(sql, args, tx);

    /// <summary>One booking at a time per property (held until the transaction ends).</summary>
    public async Task LockProperty(int pid)
    {
        var rc = await conn.ExecuteScalarAsync<int>(
            @"DECLARE @r INT; EXEC @r = sp_getapplock @Resource = @res, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000; SELECT @r;",
            new { res = "pms-property-" + pid }, tx);
        if (rc < 0) throw new ApiException(503, "The property is busy. Please try again.");
    }
}
