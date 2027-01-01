/* Marsad branch survey: read only, one result column, SQL Server 2005 and later (also a database at compatibility level 80).
   Writes nothing to APEX; only a table variable of this window. Prints no customer, price, user name or password.
   SHA-256 does not exist inside SQL 2005, so the database id is printed (G|) and make-provision.py works out the same
   fingerprint that Read-LocalApex.ps1 does. */
USE [Resturant]
GO
SET NOCOUNT ON
SET LOCK_TIMEOUT 1500
SET DEADLOCK_PRIORITY LOW
SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED
DECLARE @o TABLE (n int IDENTITY(1,1) PRIMARY KEY, line nvarchar(1000) COLLATE Latin1_General_BIN)

INSERT @o(line) SELECT N'MARSAD-SURVEY-2005|1'
INSERT @o(line) SELECT N'V|' + REPLACE(REPLACE(REPLACE(@@VERSION, CHAR(13), N' '), CHAR(10), N' '), CHAR(9), N' ')
INSERT @o(line) SELECT N'E|' + CONVERT(nvarchar(128), SERVERPROPERTY('Edition')) + N'|compat ' + CONVERT(nvarchar(10), compatibility_level) FROM sys.databases WHERE database_id = DB_ID()
INSERT @o(line) SELECT N'I|' + CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) + N'|' + CONVERT(nvarchar(128), SERVERPROPERTY('MachineName')) + N'|' + DB_NAME() + N'|' + CONVERT(nvarchar(128), SERVERPROPERTY('ProductVersion'))
INSERT @o(line) SELECT N'G|' + CONVERT(nvarchar(36), database_guid) FROM sys.database_recovery_status WHERE database_id = DB_ID()
-- Unknown counts as a right, never as "no right".
INSERT @o(line) SELECT N'R ' + CONVERT(nvarchar(1), ISNULL(IS_SRVROLEMEMBER('sysadmin'), 1)) + N' ' + CONVERT(nvarchar(1), ISNULL(IS_SRVROLEMEMBER('securityadmin'), 1))
  + N' ' + CONVERT(nvarchar(1), ISNULL(IS_MEMBER('db_owner'), 1)) + N' ' + CONVERT(nvarchar(1), ISNULL(IS_MEMBER('db_datawriter'), 1))
  + N' ' + CONVERT(nvarchar(1), ISNULL(IS_MEMBER('db_ddladmin'), 1)) + N' ' + CONVERT(nvarchar(1), ISNULL(HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'CONTROL'), 1))

IF OBJECT_ID(N'dbo.Orders_M_Daily') IS NULL
  INSERT @o(line) SELECT N'X|no Orders_M_Daily here; database: ' + name FROM sys.databases WHERE database_id > 4 ORDER BY name
ELSE
BEGIN
  INSERT @o(line)
  EXEC (N'SELECT N''O '' + CONVERT(nvarchar(12), BranchNo) + N'' '' + CONVERT(nvarchar(12), COUNT(*)) FROM dbo.Orders_M_Daily
    WHERE OrderDate >= DATEADD(day, DATEDIFF(day, 0, GETDATE()) - 2, 0) AND OrderDate < DATEADD(day, DATEDIFF(day, 0, GETDATE()) + 1, 0)
    GROUP BY BranchNo ORDER BY BranchNo')
  INSERT @o(line)
  SELECT N'S|' + s.name + N'|' + t.name + N'|' + CONVERT(nvarchar(10), c.column_id) + N'|' + c.name + N'|' + ty.name + N'|' + CONVERT(nvarchar(10), c.max_length)
    + N'|' + CONVERT(nvarchar(10), c.precision) + N'|' + CONVERT(nvarchar(10), c.scale) + N'|' + CASE WHEN c.is_nullable = 1 THEN N'True' ELSE N'False' END
  FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
  JOIN sys.columns c ON c.object_id = t.object_id JOIN sys.types ty ON c.user_type_id = ty.user_type_id
  WHERE s.name = 'dbo' AND t.name IN ('Counter','Orders_M_Daily','Orders_D_Daily','Orders_M','Orders_D','DOrders_M','DOrders_D','Items','ItemsBranches','Users','Invoice','StoppedItems','CLedges','OrderLog')
  ORDER BY s.name, t.name, c.column_id
END
INSERT @o(line) SELECT N'END|' + CONVERT(nvarchar(10), COUNT(*)) FROM @o
SELECT line AS MarsadSurvey FROM @o ORDER BY n
