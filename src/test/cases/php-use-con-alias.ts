/* Caso en línea: PHP: use con alias */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = "PHP: use con alias";

export function run() {
  const g = analyze([
    { path: 'Repo.php', text: '<?php\nnamespace App\\Data;\nclass Repository {\n  public function save($x) { }\n}\nclass Cache {\n  public function save($x) { }\n}\n' },
    {
      path: 'Svc.php',
      text: '<?php\nuse App\\Data\\Repository as Repo;\nclass Service {\n  public function __construct(private Repo $repo) { }\n  public function store($x) { $this->repo->save($x); }\n}\n',
    },
  ]);
  expectEdge(g, 'Service.store', 'Repository.save', 'call');
}
