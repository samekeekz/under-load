// System.Threading.Lock в многопоточной браузерной сборке .NET 10 ломается, когда за него спорят потоки:
// зависает или кидает SynchronizationLockException. На нём держатся таймеры, то есть Task.Delay и таймауты.
// Здесь его методы переводятся на Monitor, который в браузере работает верно. Смысл и имена прежние.
// Запуск: fix-lock System.Private.CoreLib.dll (файл переписывается на месте, рядом остаётся отметка .fixed)
using Mono.Cecil;
using Mono.Cecil.Cil;

var core = ModuleDefinition.ReadModule(args[0], new ReaderParameters { InMemory = true });
TypeDefinition gate = core.GetType("System.Threading.Lock"), monitor = core.GetType("System.Threading.Monitor"), id = gate.NestedTypes.Single(t => t.Name == "ThreadId");
MethodDefinition Find(TypeDefinition type, string name, params string[] parameters) => type.Methods.Single(m => m.Name == name && m.Parameters.Select(p => p.ParameterType.Name).SequenceEqual(parameters));
MethodDefinition enter = Find(monitor, "Enter", "Object"), tryEnter = Find(monitor, "TryEnter", "Object", "Int32"), exit = Find(monitor, "Exit", "Object"), entered = Find(monitor, "IsEntered", "Object"), number = Find(id, ".ctor", "UInt32");

void Replace(MethodDefinition method, Action<ILProcessor> write)
{
    var attributes = method.ImplAttributes;
    method.Body = new MethodBody(method); method.ImplAttributes = attributes;
    write(method.Body.GetILProcessor());
}
Replace(Find(gate, "Enter"), il => { il.Emit(OpCodes.Ldarg_0); il.Emit(OpCodes.Call, enter); il.Emit(OpCodes.Ret); });
Replace(Find(gate, "EnterAndGetCurrentThreadId"), il => { il.Emit(OpCodes.Ldarg_0); il.Emit(OpCodes.Call, enter); il.Emit(OpCodes.Ldc_I4_1); il.Emit(OpCodes.Newobj, number); il.Emit(OpCodes.Ret); });
Replace(Find(gate, "TryEnter"), il => { il.Emit(OpCodes.Ldarg_0); il.Emit(OpCodes.Ldc_I4_0); il.Emit(OpCodes.Call, tryEnter); il.Emit(OpCodes.Ret); });
Replace(Find(gate, "TryEnter_Outlined", "Int32"), il => { il.Emit(OpCodes.Ldarg_0); il.Emit(OpCodes.Ldarg_1); il.Emit(OpCodes.Call, tryEnter); il.Emit(OpCodes.Ret); });
// вошли: номер 1, не вошли: 0
Replace(Find(gate, "TryEnter_Inlined", "Int32"), il => { il.Emit(OpCodes.Ldarg_0); il.Emit(OpCodes.Ldarg_1); il.Emit(OpCodes.Call, tryEnter); il.Emit(OpCodes.Newobj, number); il.Emit(OpCodes.Ret); });
Replace(Find(gate, "Exit"), il => { il.Emit(OpCodes.Ldarg_0); il.Emit(OpCodes.Call, exit); il.Emit(OpCodes.Ret); });
Replace(Find(gate, "Exit", "ThreadId"), il => { il.Emit(OpCodes.Ldarg_0); il.Emit(OpCodes.Call, exit); il.Emit(OpCodes.Ret); });
Replace(Find(gate, "get_IsHeldByCurrentThread"), il => { il.Emit(OpCodes.Ldarg_0); il.Emit(OpCodes.Call, entered); il.Emit(OpCodes.Ret); });
core.Write(args[0]);
File.WriteAllText(args[0] + ".fixed", "");
Console.WriteLine("Lock переведён на Monitor");
