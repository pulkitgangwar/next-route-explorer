# Route Explorer for Next.js

See every page, layout, route handler, middleware and server action in your App Router project. Jump to any of them in one click, and send test requests to your API routes without leaving VS Code.

![The Route Explorer sidebar beside a route file, with a GET request to /api/products showing its 200 response](images/overview.png)

## Features

### Your whole app in one list

Click the Route Explorer icon in the Activity Bar. Everything is grouped by type and labelled with its real URL, however deep the file is. Click a row to jump straight to the function behind it.

<img src="images/tree.png" width="300" alt="Sidebar listing pages, layouts, route handlers, middleware and server actions, each with a count">

- **Route groups, parallel routes and intercepting routes** show the URL they serve, with the folder beside it.
- **Route handlers** get one row per method, so `GET` and `POST` in the same file are listed separately.
- **Server actions** are found in `'use server'` files and inline inside components.
- **Middleware** includes `proxy.ts`, its new name in Next.js 16.

The list updates as you add, edit and delete files.

### Send a test request

Hover over a route handler and press the play button. `GET` requests are sent straight away. Anything that could change data opens the form and waits for you to press **Send**.

<img src="images/post.png" width="470" alt="A POST request to /api/products with a JSON body, and its 201 Created response">

Press Ctrl+Enter, or Cmd+Enter on a Mac, to send from any field.

### Fill in dynamic segments

Routes like `/api/orders/[id]` get a field for each segment, and the final URL is shown as you type. Catch-all segments such as `[...slug]` work too.

<img src="images/params.png" width="470" alt="A PATCH request to /api/orders/[id] with 1042 filled in, and the final URL beside the Send button">

### See redirects

Redirects are shown, not followed. If middleware is sending your request to a login page, you will know.

<img src="images/redirect.png" width="470" alt="A 307 Temporary Redirect response that points to /login">

### Works with monorepos

Each Next.js project gets its own section and its own base URL. Other frameworks that use an `app` folder, such as Expo Router, are left out.

## Where requests go

Requests go to `http://localhost`, on the port in your project's `dev` script. For example, `next dev -p 3001` means port 3001. If the script does not name a port, 3000 is used. A `basePath` in your Next.js config is added for you.

Start your dev server first. To use a different address, change **Base URL** in the form, or set it permanently:

| Setting | Default | What it does |
|:--|:--|:--|
| `routeExplorer.baseUrl` | Empty | Address for test requests, such as `http://localhost:4000`. Leave it empty to detect the port. |

## Questions

**Is anything I type saved?** No. Form contents, including tokens in headers, are kept in memory and forgotten when you close the window.

**Does it send any data?** Only the test requests you make, to the address shown in the form. There is no telemetry.

**Why can't I send a request to a server action?** Next.js gives server actions private IDs that change between builds, so they cannot be called reliably from outside your app. You can still jump to them.

**Why is a route listed as `ANY`?** The file uses `export * from`, so its methods are defined somewhere else. You can pick the method in the form.

**Why is a page missing?** Folders that start with an underscore are private in Next.js, so they are left out. Custom `pageExtensions` are not supported yet.

**Does it work with the Pages Router?** No, only the App Router.

Something listed wrongly? Please [open an issue](https://github.com/pulkitgangwar/next-route-explorer/issues) with the folder path and what you expected to see.

## Development

You need Node.js 24.

```sh
npm install
npm test                    # unit tests
npm run test:integration    # tests inside a real VS Code
npm run package             # builds the .vsix file
```

Press F5 in VS Code to try your changes in a new window. The integration tests download a copy of VS Code. To use one you already have, set `VSCODE_PATH` to its executable.

## License

[MIT](LICENSE)
