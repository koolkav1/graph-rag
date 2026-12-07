# Profile: Python web (FastAPI, Django and DRF, Flask)

Read the shared contract in [README.md](README.md) first.

## 1. When this profile applies

- `pyproject.toml`, `requirements*.txt`, `setup.cfg` or `Pipfile` listing
  `fastapi`, `django`, `djangorestframework`, `flask`, `celery`; or
  `manage.py`, `settings.py`, `urls.py`.
- `detected`: `language: "python"`, `requires_python`, framework names and
  major versions from the dependency files, `orm` (`sqlalchemy`, `django`,
  `tortoise`, raw driver), `settings_module` used, `source_roots`.

## 2. Parser and runtime

| Package (PyPI)            | Licence         | Use                                                      |
| ------------------------- | --------------- | -------------------------------------------------------- |
| standard library `ast`    | PSF             | Parse every `.py` file; positions for `lines`            |
| `sqlglot` 30.35.0         | MIT             | Parse SQL strings (dialects `postgres`, `tsql`, `mysql`) |
| `libcst` 1.9.0 (optional) | MIT (parts PSF) | Only if you need exact source spans `ast` lacks          |

Runtime: CPython 3.12 or newer, and at least as new as the repo's
`requires_python` (the `ast` module only parses syntax its own version knows).
Never import the app's modules, never call `importlib`, never run
`manage.py` or `django.setup()`: importing executes code. Do not create a
virtualenv for the app or install its requirements.

Static resolution you must build:

1. Module map: every `.py` under the source roots (`src/` layout, packages
   with `__init__.py`, namespace packages) to its dotted name.
2. Per module, a symbol table: top-level defs, classes and their methods,
   assignments, `from x import y as z`, `import x.y`, `__all__`, relative
   imports.
3. Name resolution: a `Name` resolves through local scope, enclosing function,
   module, imports (recursively through re-exports in `__init__.py`).
4. Attribute calls resolve when the receiver's type is known from: a class
   instantiation assigned in scope, a parameter or attribute annotation, a
   `self.x = Cls(...)` assignment in `__init__`, a FastAPI `Depends(provider)`
   whose provider has a return annotation or returns `Cls(...)`.

## 3. Entry points

FastAPI:

- `@app.get|post|put|patch|delete|options|head(path)` and
  `@router.<verb>(path)`; `@app.api_route(path, methods=[...])` (one endpoint
  per method); `app.websocket(path)` gives `HUB <path>/connect`.
- Prefix chain: `APIRouter(prefix=...)` + `include_router(router, prefix=...)`
  (repeatable, nested) + `root_path` / mount path (`app.mount("/v1", sub)`).
- `auth`: `Depends`/`Security` dependencies on the route, the router
  (`dependencies=[...]`) and the app; record the dependency function name, plus
  `Security(..., scopes=[...])` scope literals.
- Types: the Pydantic-model parameter (not path or query) is `request_type`;
  `response_model=` or the return annotation is `response_type`.

Django and DRF:

- Start at `ROOT_URLCONF` from settings (read `settings.py` as source, do not
  import it). Walk `urlpatterns`: `path()`, `re_path()`, `include()` (module
  string or list), with prefixes.
- Converters: `<int:pk>` gives `{pk}`. `re_path` named groups `(?P<pk>[0-9]+)`
  give `{pk}`; strip `^` and `$`; any other regex in a segment: keep the text
  and add the endpoint to `detected.regex_routes`.
- Function views: verb from `@require_http_methods([...])`, `@require_GET`,
  `@api_view(['GET', 'POST'])` (DRF); otherwise `ANY`. Class views
  (`View`, `APIView`, generic views): one endpoint per defined handler method
  (`get`, `post`, ...) or per method the generic base provides.
- DRF routers: `router.register(r'invoices', InvoiceViewSet, basename=...)`.
  `list`/`create` on `invoices`, `retrieve`/`update`/`partial_update`/`destroy`
  on `invoices/{pk}` (or `lookup_field`). `@action(detail=True,
methods=['post'], url_path='credit-notes')` gives
  `POST invoices/{pk}/credit-notes`. Include only the actions the viewset
  defines or inherits (`ModelViewSet` has all six, `ReadOnlyModelViewSet` two).
- `auth`: `permission_classes` (view, then `DEFAULT_PERMISSION_CLASSES` in
  settings), `@login_required`, `@permission_required('x')` literals.

Flask:

- `@app.route(path, methods=[...])` (default `GET`), `@bp.get(path)`,
  `Blueprint(url_prefix=...)` + `register_blueprint(bp, url_prefix=...)`,
  `add_url_rule`, `MethodView` classes. `<int:id>` gives `{id}`.
- `auth`: decorators such as `@login_required`, `@jwt_required()`, custom
  role decorators with literal arguments.

Non-HTTP:

- Celery: `@shared_task`, `@app.task`, `@celery.task` (`MESSAGE
celery/<task name>`); `beat_schedule` entries (`JOB job/<entry name>`).
- Django management commands (`management/commands/*.py`, `Command.handle`):
  `JOB job/manage.<command>`. APScheduler `add_job` with a function reference.
- Kafka or AMQP consumers whose handler is a named function: `MESSAGE`.
- Types and parameters (README, "types and params"): read Pydantic models
  and dataclasses from the AST and their annotations (never import them to
  call `model_json_schema()`): `Optional[X]`/`X | None` add `"null"`, a
  default makes a field not required, `Literal[...]` and `Enum` subclasses
  give `enum`, `Field(alias=...)` renames. DRF serializers: declared fields
  with their kinds. Params: FastAPI path and `Query`/`Header` parameters
  with their annotations; Django and Flask path converters (`<int:id>`
  gives `integer`).

## 4. Call chain resolution

- `task.delay(...)` / `apply_async` / `send_task("name")`: resolves to the
  task function; add it to `calls`.
- Django signals (`post_save.connect(handler)`, `@receiver`): calls on
  `save()` of that model include the handler.
- Decorators: look through a decorator to the wrapped function; do not add the
  decorator itself to `calls` unless it is a repo function that calls repo code.
- `getattr(obj, name)()`, `**kwargs` dispatch, monkey-patching, `globals()`:
  unresolved.
- Duck typing with several matching classes: unresolved.

## 5. Data access and flags

- SQLAlchemy: `__tablename__` (and `__table_args__ = {"schema": ...}`) or
  `Table("invoices", metadata, schema=...)`. `select(Invoice)`,
  `session.query(Invoice)`, `session.get` read; `session.add`, `delete`,
  `update(Invoice)`, `insert(Invoice)` write. `text("...")` strings: parse with
  `sqlglot`; f-strings or `%` formatting with non-constant parts: dynamic SQL.
- Django ORM: `Meta.db_table`, else `<app_label>_<model name lower>`.
  `Model.objects.filter/get/all/...` read; `create`, `save`, `update`,
  `delete`, `bulk_*` write. `raw()`, `cursor.execute()`: parse the SQL.
- Raw drivers (`psycopg`, `pyodbc`, `asyncpg`): parse the SQL literal.
- Flags: `os.environ["X"]`, `os.getenv("X")` give `config:X`; Django
  `settings.X` gives `config:settings.X`; Pydantic `BaseSettings` fields read
  give `config:<field>`; feature-flag SDK checks with literal keys give
  `feature:<key>`.

Database and runtime (README, "database and runtime"):

- `database`: SQL migration files parse with the SQL profile. Alembic and
  Django migrations are Python: read `op.create_table`, `op.add_column`,
  `op.create_index` and `migrations.CreateModel`/`AddField` from the AST in
  revision order. Without migrations, read SQLAlchemy models
  (`mapped_column(Numeric(12, 2), nullable=False, server_default=...)`,
  `ForeignKey("billing.invoices.id", ondelete="CASCADE")`, `Index`,
  `UniqueConstraint`, `CheckConstraint`) or Django models (field class and
  options). A column whose database type the source does not state has
  `type: { "unresolved": "<reason>" }`. Write `server_default` and
  `Computed(...)` text as written; a Python-side `default=` is not a
  database default (`null`).
- `driver`: the DB-API package the URL or code names (`psycopg`,
  `asyncpg`, `pyodbc`), version from `poetry.lock` or `uv.lock`, else an
  `==` pin in the requirements, else `null`.
- `settings`: `os.environ["INVOICING_DB_CONNECTION"]`, `os.getenv(...)`,
  a `BaseSettings` field (its environment name: `env_prefix` plus the field,
  or its `alias`), and the names read into Django's `DATABASES`.
- `sign_in`: `pyodbc` keywords in code (`Authentication=ActiveDirectoryMsi`,
  or an access token passed in `attrs_before`, is `entra_token`;
  `Trusted_Connection=yes` is `integrated`); `user` and `password`
  arguments are `sql_login`; `create_engine` on one URL setting is `url`.
  Keywords visible in code, or in a committed config file with no secret
  on the line, decide `sign_in`; when the whole connection, credentials
  included, comes from one setting the source never opens up, it is
  `url`.
- `pooling`: literal `pool_size`, `max_overflow` and `pool_recycle`
  arguments of `create_engine`, and Django `CONN_MAX_AGE`; none written:
  unresolved.
- `auth.scheme`: an `HTTPBearer` or `OAuth2PasswordBearer` dependency that
  calls `jwt.decode`, or DRF `JWTAuthentication`, is `jwt_bearer`; DRF
  `SessionAuthentication` or Flask-Login is `cookie_session`;
  `BasicAuthentication` is `basic`; `TokenAuthentication` is `api_key`.
  Settings: the names read for `issuer`, `audience`, `key` and the JWKS
  URL. `roles_claim`: the payload key read for roles (`payload["roles"]`).
- `tenancy`: a `do_orm_execute` event adding `with_loader_criteria` on a
  tenant column, or a Django manager whose `get_queryset` filters on it, is
  `column`; `django-tenants` is `schema`.

## 6. Frontend

Not applicable. Django templates and Jinja are not parsed.

## 7. Known traps

- `include()` with a module string (`"invoices.urls"`) must resolve through
  the module map, not by importing.
- Routers registered in a loop or from settings: unresolved,
  `detected.dynamic_routes`.
- `if TYPE_CHECKING:` imports exist only for types; still use them for
  resolution.
- Several settings modules (`settings/base.py`, `prod.py`): read the one named
  by `DJANGO_SETTINGS_MODULE` in `manage.py`; record the choice.
- Python 2 files fail to parse; list them in `detected.parse_failures`.

## 8. Test fixtures

| Fixture                                                                                                                                   | Expected fragment                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| FastAPI `APIRouter(prefix="/invoices")`, `include_router(r, prefix="/api")`, `@r.get("/{invoice_id}")`                                    | `GET api/invoices/{invoice_id}`, symbol `billing.invoices.routes.get_invoice` |
| FastAPI `Depends(require_role("Finance.Write"))` on the router                                                                            | `auth` includes `Finance.Write`                                               |
| DRF `ModelViewSet` registered as `invoices` with `@action(detail=True, methods=["post"], url_path="credit-notes")`                        | 6 CRUD endpoints plus `POST invoices/{pk}/credit-notes`                       |
| Django `path("invoices/<int:pk>/", InvoiceDetail.as_view())` with `get` and `delete`                                                      | two endpoints                                                                 |
| Flask blueprint `url_prefix="/api"`, `@bp.route("/invoices", methods=["GET","POST"])`                                                     | two endpoints                                                                 |
| Celery `@shared_task def send_reminders()` and a `beat_schedule` entry                                                                    | one `MESSAGE` and one `JOB` endpoint                                          |
| View calls `send_reminders.delay()`                                                                                                       | `calls` contains the task                                                     |
| SQLAlchemy `session.add(Invoice(...))` with `__tablename__ = "invoices"` on Postgres                                                      | `db_objects: ["public.invoices"]`                                             |
| `cursor.execute(f"select * from {table}")`                                                                                                | dynamic SQL entry in `unresolved_calls`                                       |
| `@router.get("/invoices/{id}", response_model=Invoice) def get(id: int)` with `class Invoice(BaseModel): status: Literal["Open", "Paid"]` | `types` Invoice with `status` as `enum`, `params` id as `integer`             |
| `create_engine(os.environ["INVOICING_DB_CONNECTION"], pool_size=5)`; `HTTPBearer` dependency calling `jwt.decode`                         | `sign_in: url`, `pooling: { pool_size: 5 }`, `scheme: jwt_bearer`             |

## 9. Done when

- [ ] Every fixture passes and the output validates against the schema.
- [ ] No module of the app was imported (grep the extractor for `import_module`,
      `__import__`, `exec`).
- [ ] Prefixes from routers, blueprints and `include()` are applied.
- [ ] Celery tasks and beat entries are present.
