# PocketBase Go Test

A small Go project built with [PocketBase](https://pocketbase.io/).

The application starts a PocketBase server, serves static files from an optional `pb_public` directory, and exposes a custom `GET /hello` endpoint.

## Features

- PocketBase server bootstrap in Go
- Optional static file hosting from `pb_public`
- Custom JSON endpoint at `/hello`
- VS Code debugging configuration for Go and Delve

## Requirements

- Go `1.26.1` or newer
- Delve debugger (`dlv`) for debugging

## Project Structure

- `main.go` - application entry point
- `go.mod` - Go module definition and dependencies
- `pb_data/` - PocketBase local data directory
- `.vscode/launch.json` - VS Code debug configurations

## Run the App

From the project root:

```bash
go run . serve
```

PocketBase usually starts on `http://127.0.0.1:8090`.

## Available Routes

### `GET /hello`

Returns a JSON response:

```json
{ "success": true }
```

### Static Files

If a `pb_public/` directory exists, files are served from it.

## PocketBase Admin UI

After the server starts, open:

- `http://127.0.0.1:8090/_/`

Use that page to create the initial admin account if needed.

## Debugging in VS Code

This project includes ready-to-use debug configurations in `.vscode/launch.json`.

### Launch configurations

- `Debug PocketBase` - runs the project with the `serve` argument
- `Debug Current File` - debugs the package in the current file directory
- `Attach to Delve` - attaches to a Delve server on port `2345`

### Start debugging

1. Open the Run and Debug view in VS Code.
2. Select `Debug PocketBase`.
3. Start debugging.

### Attach to Delve manually

If needed, start Delve manually:

```bash
dlv debug . --headless --listen=:2345 --api-version=2 --accept-multiclient -- serve
```

Then run the `Attach to Delve` configuration in VS Code.

## Notes

- `pb_data/` contains the local PocketBase database and app state.
- `pb_public/` is optional and can be added later for static assets.
- The custom route is registered during the PocketBase serve lifecycle.

## Main Dependency

- `github.com/pocketbase/pocketbase v0.36.6`
