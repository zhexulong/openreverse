using DesktopBroker.FlaUi;
using DesktopBroker.Models;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace DesktopBroker;

public static class BrokerHostFactory
{
    public static IWebHost CreateHost(BrokerOptions brokerOptions, Func<IBrokerAutomationSession>? sessionFactory = null)
    {
        var hostBuilder = new WebHostBuilder()
            .UseKestrel()
            .UseUrls(brokerOptions.Endpoint)
            .ConfigureServices(services =>
            {
                services.AddRouting();
                services.AddSingleton(brokerOptions);
                services.AddSingleton<IBrokerAutomationSessionRegistry>(_ =>
                    new BrokerAutomationSessionRegistry(() => sessionFactory?.Invoke() ?? new FlaUiSession()));
                services.AddSingleton<BrokerRequestHandler>();
            })
            .Configure(app =>
            {
                app.UseRouting();
                app.UseEndpoints(endpoints =>
                {
                    endpoints.MapGet("/health", async context =>
                    {
                        context.Response.ContentType = "application/json; charset=utf-8";
                        await context.Response.WriteAsJsonAsync(new
                        {
                            status = "ok",
                            host = brokerOptions.Host,
                            port = brokerOptions.Port,
                            processId = Environment.ProcessId,
                            windows = OperatingSystem.IsWindows(),
                            runtime = "OpenReverse.UiaHost",
                            timestamp = DateTimeOffset.UtcNow.ToString("O")
                        }, context.RequestAborted);
                    });

                    endpoints.MapPost("/v1/action", async context =>
                    {
                        if (!string.IsNullOrWhiteSpace(brokerOptions.ApiKey))
                        {
                            var supplied = context.Request.Headers.Authorization.ToString();
                            if (!string.Equals(supplied, $"Bearer {brokerOptions.ApiKey}", StringComparison.Ordinal))
                            {
                                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                                return;
                            }
                        }

                        var request = await context.Request.ReadFromJsonAsync<OpenReverseHostRequestEnvelope>(cancellationToken: context.RequestAborted);

                        if (request is null)
                        {
                            context.Response.StatusCode = StatusCodes.Status400BadRequest;
                            await context.Response.WriteAsync("Broker request body was empty or invalid JSON.", context.RequestAborted);
                            return;
                        }

                        var handler = context.RequestServices.GetRequiredService<BrokerRequestHandler>();
                        var response = await handler.HandleAsync(request, context.RequestAborted);

                        context.Response.ContentType = "application/json; charset=utf-8";
                        await context.Response.WriteAsJsonAsync(response, context.RequestAborted);
                    });
                });
            });

        return hostBuilder.Build();
    }
}
