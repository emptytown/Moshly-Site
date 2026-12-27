-- The image of a project, shown by the tools that load it (functions/api/_project-image.js).
CREATE TABLE IF NOT EXISTS project_images (
  project_id TEXT PRIMARY KEY NOT NULL,
  image TEXT NOT NULL,             -- data URL, 128 px square, 42,000 characters at most
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
