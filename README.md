# AppwriteSync

TUI tool for syncing between Appwrite projects.

**USE AT YOUR OWN RISK.** This tool directly accesses your Appwrite databases and can modify data. Always backup your data before use. The authors are not responsible for any data loss or corruption.

## Installation

```bash
npm install
npm run build
```

## Usage

```bash
# Run the TUI
npm start
# or
node dist/index.js

# CLI options
appwritesync --help        # Show help
appwritesync --version     # Show version
appwritesync --config path # Use custom config file
```

## Global Install

```bash
npm install -g .
appwritesync
```

## Features

- Sync databases, collections, attributes, indexes, documents
- Sync buckets and files
- Supports Appwrite SDK v17 and v21+
- Bidirectional sync between any version combination
- Profile management for multiple Appwrite projects
- Proxy mode for request interception

## License

MIT
