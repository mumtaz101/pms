FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Pms.Api/Pms.Api.csproj Pms.Api/
RUN dotnet restore Pms.Api/Pms.Api.csproj
COPY Pms.Api/ Pms.Api/
RUN dotnet publish Pms.Api/Pms.Api.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app .
ENV ASPNETCORE_HTTP_PORTS=4000
EXPOSE 4000
USER $APP_UID
ENTRYPOINT ["dotnet", "Pms.Api.dll"]
