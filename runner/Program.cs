// Компилирует и выполняет код ученика прямо в браузере. Живёт в отдельной рамке:
// если код завис, страница убирает рамку целиком и создаёт новую.
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;
using System.Text;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

[assembly: SupportedOSPlatform("browser")]
Console.WriteLine("runner ready");

public static partial class Runner
{
    static readonly List<MetadataReference> Refs = [];
    static readonly CSharpParseOptions Parse = new(LanguageVersion.CSharp14, DocumentationMode.None); // с разбором документации сборка изредка падала на System.Xml
    static readonly SyntaxTree Prelude = CSharpSyntaxTree.ParseText("""
        global using System;
        global using System.Collections.Concurrent;
        global using System.Collections.Generic;
        global using System.Diagnostics;
        global using System.IO;
        global using System.Linq;
        global using System.Net.Http;
        global using System.Text;
        global using System.Threading;
        global using System.Threading.Channels;
        global using System.Threading.Tasks;
        global using Microsoft.Extensions.DependencyInjection;

        /// Проверки заданий. Результаты идут мимо консоли, поэтому печать ученика не может их вытеснить.
        public static class T
        {
            public static void Check(string name, bool ok, string? detail = null) =>
                ((Action<string>)AppContext.GetData("under-load.check")!)($"{(ok ? "ok" : "no")}\u0002{name}\u0002{(detail?.Length > 400 ? detail[..400] + "…" : detail)}\u0001");
            public static void Equal<V>(string name, V expected, V actual)
            {
                string want = $"{expected}", got = $"{actual}"; int same = 0;
                if (want.Length > 160 || got.Length > 160) while (same < want.Length && same < got.Length && want[same] == got[same]) same++;
                string Near(string s) { int from = Math.Clamp(same - 40, 0, Math.Max(0, s.Length - 1)); return s.Length <= 160 && from == 0 ? s : (from > 0 ? "…" : "") + s.Substring(from, Math.Min(120, s.Length - from)) + (from + 120 < s.Length ? "…" : ""); } // длинное показываем возле первого отличия
                Check(name, EqualityComparer<V>.Default.Equals(expected, actual), $"ожидалось {Near(want)}, получилось {Near(got)}");
            }
        }
        """, Parse, "prelude.cs");


    [JSExport]
    public static Task AddReference(byte[] dll)
    {
        Refs.Add(MetadataReference.CreateFromImage(dll));
        return Task.CompletedTask;
    }

    /// Экран — закреплённая память, которую страница читает сама, без участия .NET. Поэтому она видит вывод и состояние,
    /// даже когда все потоки пула стоят. Разметка: [фаза][длина вывода][длина проверок][длина сообщения о падении], дальше три области.
    const int Head = 4, OutputLimit = 40_000, ChecksLimit = 12_000, CrashLimit = 1_000;
    const int OutputAt = Head, ChecksAt = OutputAt + OutputLimit, CrashAt = ChecksAt + ChecksLimit;
    static readonly ushort[] Screen = GC.AllocateArray<ushort>(CrashAt + CrashLimit, pinned: true);
    static readonly object Pen = new();
    static readonly AsyncLocal<int> Turn = new(); // чей это вывод: забытый поток прошлого запуска в новый экран не пишет
    static int turn;

    [JSExport]
    public static Task<int> ScreenAddress()
    {
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Crash(e.ExceptionObject is Exception x ? $"{x.GetType().Name}: {x.Message}" : "неизвестная ошибка");
        AppDomain.CurrentDomain.ProcessExit += (_, _) => Crash("программа сама завершила процесс через Environment.Exit");
        AppContext.SetData("under-load.check", (Action<string>)(line => { if (Turn.Value == turn && !Put(2, ChecksAt, ChecksLimit - 200, line)) Put(2, ChecksAt, ChecksLimit, "\u0001no\u0002Проверки поместились\u0002их результатов слишком много, часть не показана\u0001"); })); // потерянная проверка не должна стать решённым заданием
        return Task.FromResult(Marshal.UnsafeAddrOfPinnedArrayElement(Screen, 0).ToInt32());
    }
    static void Phase(int value) => Volatile.Write(ref Screen[0], (ushort)value); // 1 компилирует, 2 выполняет, 3 упало
    static void Crash(string text) { Put(3, CrashAt, CrashLimit, text); Phase(3); }
    /// Дописывает текст в область. false, если место кончилось.
    static bool Put(int counter, int at, int limit, ReadOnlySpan<char> text)
    {
        lock (Pen)
        {
            int length = Screen[counter], room = Math.Clamp(limit - length, 0, text.Length);
            text[..room].CopyTo(MemoryMarshal.Cast<ushort, char>(Screen.AsSpan(at + length, room)));
            Volatile.Write(ref Screen[counter], (ushort)(length + room));
            return room == text.Length;
        }
    }
    static string Read(int counter, int at) { lock (Pen) return new string(MemoryMarshal.Cast<ushort, char>(Screen.AsSpan(at, Screen[counter]))); }

    [JSExport]
    public static Task<string> Run(string code, string? tests) => Task.Run(async () =>
    {
        var clock = Stopwatch.StartNew();
        Turn.Value = Interlocked.Increment(ref turn);
        lock (Pen) Array.Clear(Screen, 0, Head);
        Phase(1);
        List<SyntaxTree> trees = [Prelude, CSharpSyntaxTree.ParseText(code, Parse, "main.cs")];
        if (!string.IsNullOrEmpty(tests)) trees.Add(CSharpSyntaxTree.ParseText(tests, Parse, "tests.cs"));
        var compilation = CSharpCompilation.Create("app" + Guid.NewGuid().ToString("N"), trees, Refs,
            new CSharpCompilationOptions(OutputKind.ConsoleApplication, optimizationLevel: OptimizationLevel.Release,
                nullableContextOptions: NullableContextOptions.Enable, allowUnsafe: true, concurrentBuild: false));
        using var image = new MemoryStream();
        var emitted = compilation.Emit(image);
        var diagnostics = emitted.Diagnostics
            .Where(d => d.Severity == DiagnosticSeverity.Error || (d.Severity == DiagnosticSeverity.Warning && d.Location.GetLineSpan().Path == "main.cs"))
            .Select(d =>
            {
                var at = d.Location.GetLineSpan();
                return new { file = at.Path, line = at.StartLinePosition.Line + 1, col = at.StartLinePosition.Character + 1,
                    endLine = at.EndLinePosition.Line + 1, endCol = at.EndLinePosition.Character + 1,
                    error = d.Severity == DiagnosticSeverity.Error, id = d.Id, message = d.GetMessage() };
            }).ToArray();
        var compileMs = clock.ElapsedMilliseconds;
        if (!emitted.Success) { Phase(0); return JsonSerializer.Serialize(new { diagnostics, output = "", checks = "", cut = false, busy = 0, error = (string?)null, compileMs, runMs = 0L }); }

        var assembly = Assembly.Load(image.ToArray());
        var capture = new Capture();
        var console = Console.Out;
        Console.SetOut(TextWriter.Synchronized(capture));
        string? error = null;
        clock.Restart();
        Phase(2);
        try
        {
            // У async Main точка входа синхронная и блокирует поток, поэтому зовём сам async-метод.
            var entry = assembly.EntryPoint!;
            var main = entry.DeclaringType!.GetMethods(BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public)
                .FirstOrDefault(m => m.Name is "<Main>$" or "Main" && typeof(Task).IsAssignableFrom(m.ReturnType)) ?? entry;
            var result = main.Invoke(null, main.GetParameters().Length == 0 ? null : [Array.Empty<string>()]);
            if (result is Task task) await task;
        }
        catch (Exception e)
        {
            var real = e is TargetInvocationException { InnerException: { } inner } ? inner : e;
            error = $"{real.GetType().Name}: {real.Message}";
        }
        finally { Console.SetOut(console); }
        var runMs = clock.ElapsedMilliseconds;
        Phase(0);
        // сколько потоков пула ещё занято чужой работой: один из занятых это мы сами
        ThreadPool.GetMaxThreads(out var max, out _); ThreadPool.GetAvailableThreads(out var free, out _);
        return JsonSerializer.Serialize(new { diagnostics, output = Read(1, OutputAt), checks = Read(2, ChecksAt), cut = capture.Cut, busy = Math.Max(0, max - free - 1), error, compileMs, runMs });
    });

    sealed class Capture : TextWriter
    {
        readonly int mine = turn;
        public bool Cut { get; private set; }
        public override Encoding Encoding => Encoding.UTF8;
        public override void Write(char value) => Write([value]);
        public override void Write(string? value) => Write(value.AsSpan());
        public override void Write(char[] buffer, int index, int count) => Write(buffer.AsSpan(index, count));
        public override void Write(ReadOnlySpan<char> value) { if (Turn.Value == mine && !Put(1, OutputAt, OutputLimit, value)) Cut = true; }
    }
}
