const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const config = getDefaultConfig(projectRoot);

// Pada monorepo npm workspaces, Expo otomatis menaikkan serverRoot ke root monorepo
// sehingga Gradle `export:embed --entry-file index.ts` gagal mencari C:\desy\index.ts.
// Paksa projectRoot & unstable_serverRoot ke apps/mobile sembari tetap mengawasi workspaceRoot.
config.projectRoot = projectRoot;
config.watchFolders = Array.from(
  new Set([...(config.watchFolders || []), workspaceRoot]),
);
config.server = {
  ...config.server,
  unstable_serverRoot: projectRoot,
};
config.resolver = {
  ...config.resolver,
  nodeModulesPaths: [
    path.resolve(projectRoot, 'node_modules'),
    path.resolve(workspaceRoot, 'node_modules'),
  ],
};

module.exports = config;
