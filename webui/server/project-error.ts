export class ProjectError extends Error {
  code = "PROJECT_NOT_FOUND";
  statusCode = 404;
}
