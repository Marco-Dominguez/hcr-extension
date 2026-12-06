-- Reportes (SQL Server / T-SQL)
CREATE TABLE [dbo].[Customers] (
    [Id] INT IDENTITY PRIMARY KEY,
    [Name] NVARCHAR(100) NOT NULL
);
GO

CREATE OR ALTER PROCEDURE [dbo].[usp_CustomerOrders]
    @CustomerId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.Name, o.id, o.total
    FROM dbo.Customers c, orders o
    WHERE c.Id = @CustomerId;
END
GO

CREATE PROCEDURE dbo.usp_DailyReport
AS
BEGIN
    BEGIN TRY
        EXEC dbo.usp_CustomerOrders @CustomerId = 1;
    END TRY
    BEGIN CATCH
        PRINT 'error';
    END CATCH
END
GO

EXEC dbo.usp_DailyReport;
