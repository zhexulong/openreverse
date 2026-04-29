using DesktopBroker;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;

Console.WriteLine("OPENREVERSE_UIA_HOST_BOOTSTRAP_START");

var configuration = new ConfigurationBuilder()
    .AddEnvironmentVariables(prefix: "OPENREVERSE_UIA_HOST_")
    .AddCommandLine(args)
    .Build();

var options = new BrokerOptions
{
    Host = configuration["host"] ?? configuration["HOST"] ?? "127.0.0.1",
    Port = int.TryParse(configuration["port"] ?? configuration["PORT"], out var port) ? port : 59123,
    ApiKey = configuration["api-key"] ?? configuration["API_KEY"],
    ArtifactRoot = configuration["artifact-root"] ?? configuration["ARTIFACT_ROOT"] ?? "runtime",
};

Console.WriteLine($"OPENREVERSE_UIA_HOST_ENDPOINT={options.Endpoint}");
Console.WriteLine("OPENREVERSE_UIA_HOST_BEFORE_CREATE_HOST");

using var host = BrokerHostFactory.CreateHost(options);
var lifetime = host.Services.GetRequiredService<IHostApplicationLifetime>();

lifetime.ApplicationStarted.Register(() =>
{
    Console.WriteLine($"OPENREVERSE_UIA_HOST_LISTENING={options.Endpoint}");
});

lifetime.ApplicationStopping.Register(() =>
{
    Console.WriteLine("OPENREVERSE_UIA_HOST_STOPPING");
});

Console.WriteLine("OPENREVERSE_UIA_HOST_BEFORE_RUN");
host.Run();

public partial class Program;
