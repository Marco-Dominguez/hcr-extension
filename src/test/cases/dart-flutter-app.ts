/* Caso en línea: Dart/Flutter: app de varios archivos con estilo real (modelo, servicio, pantallas) */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Dart/Flutter: app de varios archivos';

export function run() {
  const g = analyze([
    {
      path: 'lib/models/todo.dart',
      text: `class Todo {
  final String id;
  final String title;
  bool done;
  Todo({required this.id, required this.title, this.done = false});

  factory Todo.fromJson(Map<String, dynamic> json) =>
      Todo(id: json['id'] as String, title: json['title'] as String);

  Map<String, dynamic> toJson() => {'id': id, 'title': title, 'done': done};

  Todo copyWith({bool? done}) => Todo(id: id, title: title, done: done ?? this.done);
}`,
    },
    {
      path: 'lib/services/todo_repository.dart',
      text: `import '../models/todo.dart';

abstract class TodoRepository {
  Future<List<Todo>> fetchAll();
  Future<void> save(Todo todo);
}

class HttpTodoRepository implements TodoRepository {
  final ApiClient _client;
  HttpTodoRepository(this._client);

  @override
  Future<List<Todo>> fetchAll() async {
    final data = await _client.getJson('/todos');
    return (data as List).map((e) => Todo.fromJson(e)).toList();
  }

  @override
  Future<void> save(Todo todo) async {
    await _client.postJson('/todos', todo.toJson());
  }
}

class ApiClient {
  Future<dynamic> getJson(String path) async => [];
  Future<void> postJson(String path, Object body) async {}
}`,
    },
    {
      path: 'lib/screens/todo_list_screen.dart',
      text: `import 'package:flutter/material.dart';
import '../models/todo.dart';
import '../services/todo_repository.dart';

class TodoListScreen extends StatefulWidget {
  final TodoRepository repository;
  const TodoListScreen({super.key, required this.repository});

  @override
  State<TodoListScreen> createState() => _TodoListScreenState();
}

class _TodoListScreenState extends State<TodoListScreen> {
  List<Todo> _todos = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final todos = await widget.repository.fetchAll();
    setState(() => _todos = todos);
  }

  void _toggle(Todo todo) {
    final updated = todo.copyWith(done: !todo.done);
    widget.repository.save(updated);
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Todos')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView.builder(
          itemCount: _todos.length,
          itemBuilder: (context, i) => TodoTile(todo: _todos[i], onTap: () => _toggle(_todos[i])),
        ),
      ),
    );
  }
}

class TodoTile extends StatelessWidget {
  final Todo todo;
  final VoidCallback onTap;
  const TodoTile({super.key, required this.todo, required this.onTap});

  @override
  Widget build(BuildContext context) => ListTile(title: Text(todo.title), onTap: onTap);
}`,
    },
    {
      path: 'lib/main.dart',
      text: `import 'package:flutter/material.dart';
import 'screens/todo_list_screen.dart';
import 'services/todo_repository.dart';

void main() {
  runApp(TodoApp(repository: HttpTodoRepository(ApiClient())));
}

class TodoApp extends StatelessWidget {
  final TodoRepository repository;
  const TodoApp({super.key, required this.repository});

  @override
  Widget build(BuildContext context) => MaterialApp(home: TodoListScreen(repository: repository));
}`,
    },
  ]);
  expectEdge(g, 'main', 'TodoApp.build', 'call');
  expectEdge(g, 'TodoApp.build', '_TodoListScreenState.build', 'call');
  expectEdge(g, '_TodoListScreenState.initState', '_TodoListScreenState._load', 'call');
  expectEdge(g, '_TodoListScreenState._load', 'HttpTodoRepository.fetchAll', 'call');
  expectEdge(g, '_TodoListScreenState._toggle', 'HttpTodoRepository.save', 'call');
  expectEdge(g, '_TodoListScreenState._toggle', 'Todo.copyWith', 'call');
  expectEdge(g, '_TodoListScreenState.build', '_TodoListScreenState._load', 'call');
  expectEdge(g, '_TodoListScreenState.build', '_TodoListScreenState._toggle', 'call');
  expectEdge(g, '_TodoListScreenState.build', 'TodoTile.build', 'call');
  expectEdge(g, 'HttpTodoRepository.fetchAll', 'ApiClient.getJson', 'call');
  expectEdge(g, 'HttpTodoRepository.fetchAll', 'Todo.fromJson', 'call');
  expectEdge(g, 'HttpTodoRepository.save', 'Todo.toJson', 'call');
  expectEdge(g, 'HttpTodoRepository', 'TodoRepository', 'implements');
  expectNoEdge(g, 'TodoTile.build', '_TodoListScreenState._toggle', 'call');
}
