/* Caso: los lenguajes del motor común (Lua, Objective-C, Groovy, R, VB.NET, F#, Haskell, Erlang, Perl, Zig, Julia,
   Solidity): el código pegado se reconoce, VB.NET no distingue mayúsculas y un .h de Objective-C va con el .m */
import * as fs from 'fs';
import * as path from 'path';
import { analyze, guessLanguage, Language } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'Lenguajes del motor común: código pegado, VB.NET sin mayúsculas, .h de Objective-C';

const SAMPLES: Array<[Language, string]> = [
  ['lua', 'lua/shop.lua'],
  ['objc', 'objc/Shop.m'],
  ['groovy', 'groovy/Shop.groovy'],
  ['r', 'r/shop.R'],
  ['vb', 'vb/Shop.vb'],
  ['fsharp', 'fsharp/Shop.fs'],
  ['haskell', 'haskell/Shop.hs'],
  ['erlang', 'erlang/shop.erl'],
  ['perl', 'perl/shop.pl'],
  ['zig', 'zig/shop.zig'],
  ['julia', 'julia/shop.jl'],
  ['solidity', 'solidity/Shop.sol'],
];

export function run() {
  const root = path.resolve(__dirname, '../../samples');
  for (const [lang, file] of SAMPLES) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const got = guessLanguage(text);
    check(got === lang, `código pegado de ${file} se reconoce como ${lang}${got === lang ? '' : ` (dio ${got})`}`);
  }

  // VB.NET: `me.calcular` y `CALCULAR` llegan al mismo método
  const vb = analyze([
    {
      path: 'Caja.vb',
      text: ['Public Class Caja', '    Public Function Calcular() As Integer', '        Return 1', '    End Function', '    Public Sub Cobrar()', '        Dim x = me.calcular()', '        CALCULAR()', '    End Sub', 'End Class'].join('\n'),
    },
  ]);
  expectEdge(vb, 'Caja.Cobrar', 'Caja.Calcular', 'call');

  // un .h con @interface es de Objective-C (no de C++)
  const h = analyze([{ path: 'Caja.h', text: '#import <Foundation/Foundation.h>\n@interface Caja : NSObject\n- (int)total;\n@end\n' }]);
  check(h.nodes.some((n) => n.label === 'Caja' && n.language === 'objc'), 'Caja.h con @interface se analiza como Objective-C');
}
